import { sendLoanExternalNotice } from "./loan-customer-notifications.js";
import { Prisma, type Transaction } from "@prisma/client";
import prisma from "./prisma.js";
import type { MarzPayWebhookEvent } from "./marzpay.js";
import { allocateRepayment, postSettlementJournal, type RepaymentAllocation } from "./ledger.js";
import { dispatchNextDisbursementLeg } from "./disbursements.js";
import { writeAuditEvent } from "./audit.js";
import { refundForTransaction } from "./refunds.js";
import { payoutFee } from "./payment-fees.js";
import { onDisbursementOutcome, onLoanMoneyAdjusted, onRepaymentOutcome } from "./tibapay-outbox.js";
import { recoverOffsetsForLeg } from "./tibapay-hospital-ops.js";

/**
 * Applies one final or interim MarzPay status (from an authenticated callback, a status
 * lookup, or a staff-triggered verification) to Kuula's records. Every money-changing
 * step claims a still-pending row atomically, so repeated or concurrent deliveries of
 * the same event can never post twice.
 */
export interface SettlementOutcome {
  httpStatus: number;
  body: Record<string, unknown>;
}

interface LinkedLeg {
  leg_id: string;
  batch_id: string;
  sequence: number;
  leg_amount: bigint;
  leg_status: string;
  approved_amount: bigint;
  total_planned: bigint;
  total_settled: bigint;
  application_id: string;
  user_id: string;
  loan_id: string;
  beneficiary_type: string;
}

/** Settled transactions whose MarzPay charge was estimated from the tariff; finance confirms it. */
export const FEE_UNCONFIRMED = "fee_unconfirmed";

/** Transactions whose outcome is not yet known; a provider-confirmed status may settle them. */
export const AWAITING_PROVIDER = "awaiting_provider";

function attemptsArray(value: Prisma.JsonValue): Prisma.JsonArray {
  return Array.isArray(value) ? value as Prisma.JsonArray : [];
}

function currencyMismatch(event: MarzPayWebhookEvent): boolean {
  return Boolean(event.currency) && event.currency !== "UGX";
}

async function findTransaction(event: MarzPayWebhookEvent): Promise<Transaction | null> {
  for (const reference of [event.reference, event.alternateReference]) {
    if (!reference) continue;
    const found = await prisma.transaction.findUnique({ where: { reference } });
    if (found) return found;
  }
  return null;
}

export async function settleMarzPayEvent(event: MarzPayWebhookEvent): Promise<SettlementOutcome> {
  if (!event.reference && !event.alternateReference) {
    return { httpStatus: 400, body: { error: "Webhook transaction reference is required" } };
  }
  const ledger = await findTransaction(event);
  if (!ledger) {
    console.warn(JSON.stringify({ event: "marzpay.unknown_reference", reference: event.reference, alternate: event.alternateReference }));
    return { httpStatus: 404, body: { error: "Unknown transaction reference" } };
  }
  if (event.charge !== null && (!Number.isSafeInteger(event.charge) || event.charge < 0 || ledger.type === "loan_payment" && event.charge >= Number(ledger.amount))) {
    return { httpStatus: 409, body: { error: "Invalid provider fee" } };
  }
  if (ledger.provider !== "marzpay") return { httpStatus: 409, body: { error: "Transaction provider mismatch" } };
  // MarzPay did not state its own charge on a successful transfer. Never let that freeze
  // the customer's money: settle using the published payout tariff (no published tariff
  // exists for collections, so 0), then flag the fee for finance to confirm.
  let feeEstimated = false;
  if (ledger.status === "pending" && event.isFinal && event.isSuccess && ["loan_disbursement_leg", "loan_payment"].includes(ledger.type) && event.charge === null && ledger.providerFee === null) {
    let estimate = 0;
    if (ledger.type === "loan_disbursement_leg") {
      try { estimate = payoutFee(Number(ledger.amount)); } catch { estimate = 0; }
    }
    event = { ...event, charge: estimate };
    feeEstimated = true;
  }
  // From here on, always use Kuula's stored reference.
  const settled = { ...event, reference: ledger.reference! };
  const outcome = ledger.type === "loan_disbursement_leg" ? await settleDisbursementLeg(settled, ledger) : await settleTransaction(settled, ledger);
  if (feeEstimated && outcome.body.settled === true) {
    await prisma.transaction.updateMany({ where: { id: ledger.id, status: "completed", reconciliationStatus: "matched" }, data: { reconciliationStatus: FEE_UNCONFIRMED } });
  }
  return outcome;
}

async function holdForReconciliation(ledger: Transaction, event: MarzPayWebhookEvent, reason: string, legAndBatch?: { legId: string; batchId: string }) {
  const statements: Prisma.PrismaPromise<unknown>[] = [
    prisma.transaction.update({
      where: { id: ledger.id },
      data: {
        providerAmount: event.amount === null ? null : BigInt(event.amount),
        providerCurrency: event.currency || null,
        reconciliationStatus: "reconciliation_required",
        providerPayload: event.payload as Prisma.InputJsonValue,
      },
    }),
  ];
  if (legAndBatch) {
    statements.push(
      prisma.$executeRaw(Prisma.sql`UPDATE disbursement_legs SET status='attention_required', failure_reason=${reason}, updated_at=CURRENT_TIMESTAMP WHERE id=${legAndBatch.legId}::uuid`),
      prisma.$executeRaw(Prisma.sql`UPDATE disbursement_batches SET status='attention_required', failure_reason=${reason}, updated_at=CURRENT_TIMESTAMP WHERE id=${legAndBatch.batchId}::uuid`),
    );
  }
  await prisma.$transaction(statements);
}

async function settleDisbursementLeg(event: MarzPayWebhookEvent, ledger: Transaction): Promise<SettlementOutcome> {
  const linked = await prisma.$queryRaw<LinkedLeg[]>(Prisma.sql`
    SELECT l.id AS leg_id, l.batch_id, l.sequence, l.amount AS leg_amount, l.status AS leg_status,
           b.approved_amount, b.total_planned, b.total_settled, b.application_id, b.user_id, b.loan_id, b.beneficiary_type
    FROM disbursement_legs l
    JOIN disbursement_batches b ON b.id=l.batch_id
    WHERE l.reference=${event.reference}
    LIMIT 1
  `);
  const leg = linked[0];
  if (!leg) return { httpStatus: 409, body: { error: "Disbursement ledger linkage is invalid" } };
  const scope = { legId: leg.leg_id, batchId: leg.batch_id };

  // A mismatch is a hard stop: later events cannot settle until staff have reviewed it.
  if (ledger.status === "pending" && ledger.reconciliationStatus === "reconciliation_required") {
    return { httpStatus: 409, body: { error: "This disbursement transaction requires reconciliation review before settlement can continue", code: "DISBURSEMENT_RECONCILIATION_REQUIRED" } };
  }
  if (event.uuid && ledger.transactionId && event.uuid !== ledger.transactionId) {
    await holdForReconciliation(ledger, event, "Provider transaction identifier mismatch", scope);
    return { httpStatus: 409, body: { error: "Provider transaction identifier mismatch" } };
  }
  if (ledger.status === "pending" && event.isFinal && event.isSuccess && (event.amount === null || event.amount !== Number(ledger.amount) || currencyMismatch(event))) {
    await holdForReconciliation(ledger, event, "Provider amount or currency mismatch", scope);
    return { httpStatus: 409, body: { error: "Provider amount does not match the expected disbursement leg" } };
  }

  if (!event.isFinal) {
    await prisma.$transaction([
      prisma.transaction.updateMany({
        where: { id: ledger.id, status: "pending" },
        data: { providerStatus: event.status, transactionId: event.uuid || ledger.transactionId, providerPayload: event.payload as Prisma.InputJsonValue },
      }),
      prisma.$executeRaw(Prisma.sql`UPDATE disbursement_legs SET provider_status=${event.status}, provider_transaction_id=${event.uuid || null}, updated_at=CURRENT_TIMESTAMP WHERE id=${leg.leg_id}::uuid AND status IN ('dispatching','pending')`),
    ]);
    return { httpStatus: 200, body: { received: true, pending: true, batchId: leg.batch_id, sequence: leg.sequence } };
  }

  const result = await prisma.$transaction(async (tx) => {
    const claim = await tx.transaction.updateMany({
      where: { id: ledger.id, status: "pending" },
      data: {
        status: event.isSuccess ? "completed" : "failed",
        providerStatus: event.status,
        transactionId: event.uuid || ledger.transactionId,
        providerPayload: event.payload as Prisma.InputJsonValue,
        providerAmount: event.amount === null ? null : BigInt(event.amount),
        providerCurrency: event.currency || (event.amount === null ? null : "UGX"),
        providerFee: event.charge === null ? ledger.providerFee : BigInt(event.charge),
        reconciliationStatus: event.isSuccess ? "matched" : "reconciliation_required",
        reconciledAt: event.isSuccess ? new Date() : null,
      },
    });
    if (claim.count !== 1) return { settled: false, complete: false, shouldDispatchNext: false };

    if (event.isSuccess) {
      await postSettlementJournal(tx, { ...ledger, providerFee: event.charge === null ? ledger.providerFee : BigInt(event.charge) });
      await recoverOffsetsForLeg(tx, leg.leg_id);
      await tx.$executeRaw(Prisma.sql`
        UPDATE disbursement_legs
        SET status='settled', provider_status=${event.status}, provider_transaction_id=${event.uuid || null}, settled_at=CURRENT_TIMESTAMP, updated_at=CURRENT_TIMESTAMP
        WHERE id=${leg.leg_id}::uuid
      `);
      const totals = await tx.$queryRaw<Array<{ settled: bigint; unsettled: bigint }>>(Prisma.sql`
        SELECT COALESCE(SUM(amount) FILTER (WHERE status='settled'),0)::bigint AS settled,
               COUNT(*) FILTER (WHERE status <> 'settled')::bigint AS unsettled
        FROM disbursement_legs WHERE batch_id=${leg.batch_id}::uuid
      `);
      const totalSettled = Number(totals[0]?.settled || 0);
      const complete = totalSettled === Number(leg.total_planned) && Number(totals[0]?.unsettled || 0) === 0;

      if (complete) {
        const application = await tx.loanApplication.findUnique({ where: { id: leg.application_id } });
        if (!application) throw new Error("Loan application for disbursement batch was not found");
        const dueDate = new Date(Date.now() + application.termDays * 86_400_000);
        const existingRepayment = await tx.repayment.findFirst({ where: { userId: leg.user_id, loanId: leg.loan_id } });
        if (!existingRepayment) {
          await tx.repayment.create({
            data: { userId: leg.user_id, loanId: leg.loan_id, total: application.total, amountPaid: BigInt(0), dueDate, status: "scheduled", attempts: [] },
          });
        }
        await tx.$executeRaw(Prisma.sql`
          UPDATE disbursement_batches SET total_settled=${BigInt(totalSettled)}, status='settled', failure_reason=NULL, completed_at=CURRENT_TIMESTAMP, updated_at=CURRENT_TIMESTAMP WHERE id=${leg.batch_id}::uuid
        `);
        await tx.loanApplication.update({ where: { id: leg.application_id }, data: { status: "active", dueDate, disbursementRef: event.uuid || event.reference } });
        await tx.user.update({ where: { id: leg.user_id }, data: { loansTotal: { increment: 1 } } });
        await tx.notification.create({
          data: leg.beneficiary_type === "partner"
            ? { userId: leg.user_id, title: "Loan Disbursed", body: `Kuula has paid UGX ${Number(leg.total_planned).toLocaleString()} directly to your provider. Your repayment schedule starts today.`, type: "success" }
            : { userId: leg.user_id, title: "Loan Disbursed", body: `UGX ${Number(leg.total_planned).toLocaleString()} has been sent to Mobile Money from your UGX ${Number(leg.approved_amount).toLocaleString()} principal. Disclosed customer disbursement fee: UGX ${Number(leg.approved_amount - leg.total_planned).toLocaleString()}.`, type: "success" },
        });
        await onDisbursementOutcome(tx, leg.application_id, "settled");
      } else {
        await tx.$executeRaw(Prisma.sql`
          UPDATE disbursement_batches SET total_settled=${BigInt(totalSettled)}, status='partially_disbursed', failure_reason=NULL, updated_at=CURRENT_TIMESTAMP WHERE id=${leg.batch_id}::uuid
        `);
        await tx.notification.create({
          data: { userId: leg.user_id, title: "Loan Disbursement Progress", body: `UGX ${Number(leg.leg_amount).toLocaleString()} was sent successfully. The remaining approved amount is being processed.`, type: "info" },
        });
        await onDisbursementOutcome(tx, leg.application_id, "partially_settled");
      }
      return { settled: true, complete, shouldDispatchNext: !complete };
    }

    await tx.$executeRaw(Prisma.sql`
      UPDATE disbursement_legs SET status='failed', provider_status=${event.status}, provider_transaction_id=${event.uuid || null}, failure_reason='Provider declined or failed the disbursement', updated_at=CURRENT_TIMESTAMP WHERE id=${leg.leg_id}::uuid
    `);
    const totals = await tx.$queryRaw<Array<{ settled: bigint }>>(Prisma.sql`
      SELECT COALESCE(SUM(amount) FILTER (WHERE status='settled'),0)::bigint AS settled FROM disbursement_legs WHERE batch_id=${leg.batch_id}::uuid
    `);
    const totalSettled = Number(totals[0]?.settled || 0);
    await tx.$executeRaw(Prisma.sql`
      UPDATE disbursement_batches SET total_settled=${BigInt(totalSettled)}, status=${totalSettled > 0 ? "attention_required" : "failed"}, failure_reason='Provider declined or failed the disbursement', updated_at=CURRENT_TIMESTAMP WHERE id=${leg.batch_id}::uuid
    `);
    await onDisbursementOutcome(tx, leg.application_id, "failed");
    await tx.notification.create({
      data: {
        userId: leg.user_id,
        title: totalSettled > 0 ? "Disbursement Partially Completed" : "Disbursement Failed",
        body: totalSettled > 0
          ? `UGX ${totalSettled.toLocaleString()} has been received, but the remaining disbursement needs Kuula review. No duplicate payment will be made automatically.`
          : "The Mobile Money disbursement was not completed. Kuula will not mark the loan active until the issue is resolved.",
        type: "warning",
      },
    });
    return { settled: true, complete: false, shouldDispatchNext: false };
  });

  if (result.settled) {
    await writeAuditEvent({
      subjectUserId: leg.user_id,
      action: event.isSuccess ? "loan.disbursement_leg_settled" : "loan.disbursement_leg_failed",
      resourceType: "disbursement_batch",
      resourceId: leg.batch_id,
      metadata: { applicationId: leg.application_id, sequence: leg.sequence, reference: event.reference, amount: event.amount, charge: event.charge, providerUuid: event.uuid },
    });
  }

  if (result.settled && result.complete && event.isSuccess) {
    await sendLoanExternalNotice(leg.user_id, "Kuula loan disbursed",
      "MarzPay has confirmed settlement of your approved Kuula loan to your registered Mobile Money account. Open Kuula to review your repayment terms.");
  }

  if (result.shouldDispatchNext) {
    const nextLeg = await dispatchNextDisbursementLeg(leg.batch_id);
    if (!nextLeg.dispatched && nextLeg.reason !== "no-dispatchable-leg" && nextLeg.outcome !== "unknown") {
      await prisma.$executeRaw(Prisma.sql`
        UPDATE disbursement_batches SET status='attention_required', failure_reason=${nextLeg.reason || "Next disbursement leg could not be dispatched"}, updated_at=CURRENT_TIMESTAMP WHERE id=${leg.batch_id}::uuid
      `);
    }
  }

  return { httpStatus: 200, body: { received: true, settled: result.settled, complete: result.complete, batchId: leg.batch_id, sequence: leg.sequence } };
}

async function settleTransaction(event: MarzPayWebhookEvent, ledger: Transaction): Promise<SettlementOutcome> {
  if (event.uuid && ledger.transactionId && event.uuid !== ledger.transactionId) {
    await holdForReconciliation(ledger, event, "Provider transaction identifier mismatch");
    return { httpStatus: 409, body: { error: "Provider transaction identifier mismatch" } };
  }
  if (ledger.status === "pending" && event.isFinal && event.isSuccess && (event.amount === null || event.amount !== Number(ledger.amount) || currencyMismatch(event))) {
    await holdForReconciliation(ledger, event, "Provider amount or currency mismatch");
    return { httpStatus: 409, body: { error: "Provider amount does not match the expected transaction amount" } };
  }

  if (!event.isFinal) {
    await prisma.transaction.updateMany({
      where: { id: ledger.id, status: "pending" },
      data: { providerStatus: event.status, transactionId: event.uuid || ledger.transactionId, providerPayload: event.payload as Prisma.InputJsonValue },
    });
    return { httpStatus: 200, body: { received: true, pending: true } };
  }

  const providerFee = event.charge === null ? ledger.providerFee : BigInt(event.charge);
  const outcome = await prisma.$transaction(async (tx) => {
    const claim = await tx.transaction.updateMany({
      where: { id: ledger.id, status: "pending" },
      data: {
        status: event.isSuccess ? "completed" : "failed",
        providerStatus: event.status,
        transactionId: event.uuid || ledger.transactionId,
        providerPayload: event.payload as Prisma.InputJsonValue,
        providerAmount: event.amount === null ? null : BigInt(event.amount),
        providerCurrency: event.currency || (event.amount === null ? null : "UGX"),
        providerFee,
        // A failure is a final provider fact but still needs a person to confirm the customer outcome.
        reconciliationStatus: event.isSuccess ? "matched" : "reconciliation_required",
        reconciledAt: event.isSuccess ? new Date() : null,
      },
    });
    if (claim.count !== 1) return { settled: false, unapplied: false };

    // The journal is posted inside this database transaction, so settlement status,
    // balances and accounting either all commit or all roll back.
    // Repayment journals depend on how the money is allocated, so they are posted in
    // settleRepayment; everything else is posted here.
    if (ledger.type === "customer_refund") {
      await settleRefund(tx, { ...ledger, providerFee }, event);
      return { settled: true, unapplied: false };
    }
    if (event.isSuccess && ledger.type !== "loan_payment") await postSettlementJournal(tx, { ...ledger, providerFee });

    if (ledger.type === "loan_disbursement" && ledger.loanId) {
      await settleLegacyDisbursement(tx, ledger, event);
      return { settled: true, unapplied: false };
    }
    if (ledger.type === "loan_payment" && ledger.loanId) {
      const unapplied = await settleRepayment(tx, { ...ledger, providerFee }, event);
      return { settled: true, unapplied };
    }
    if (event.isSuccess && ledger.type === "loan_payment") await postSettlementJournal(tx, { ...ledger, providerFee, allocation: null });
    return { settled: true, unapplied: false };
  });

  if (outcome.settled) {
    await writeAuditEvent({
      subjectUserId: ledger.userId,
      action: event.isSuccess ? "payment.provider_settled" : "payment.provider_failed",
      resourceType: "transaction",
      resourceId: ledger.id,
      metadata: { reference: event.reference, providerUuid: event.uuid, type: ledger.type, amount: event.amount, charge: event.charge, unapplied: outcome.unapplied },
    });
  }
  return { httpStatus: 200, body: { received: true, settled: outcome.settled, ...(event.isFailure ? { failed: true } : {}), ...(outcome.unapplied ? { unapplied: true } : {}) } };
}

async function settleLegacyDisbursement(tx: Prisma.TransactionClient, ledger: Transaction, event: MarzPayWebhookEvent) {
  const application = await tx.loanApplication.findFirst({ where: { applicantId: ledger.userId, loanId: ledger.loanId } });
  if (!application) throw new Error("Loan application for disbursement was not found");
  if (event.isSuccess) {
    const dueDate = new Date(Date.now() + application.termDays * 86_400_000);
    const existingRepayment = await tx.repayment.findFirst({ where: { userId: ledger.userId, loanId: ledger.loanId! } });
    if (!existingRepayment) {
      await tx.repayment.create({ data: { userId: ledger.userId, loanId: ledger.loanId!, total: application.total, amountPaid: BigInt(0), dueDate, status: "scheduled", attempts: [] } });
    }
    await tx.loanApplication.update({ where: { id: application.id }, data: { status: "active", dueDate, disbursementRef: event.uuid || event.reference } });
    await tx.user.update({ where: { id: ledger.userId }, data: { loansTotal: { increment: 1 } } });
    await tx.notification.create({ data: { userId: ledger.userId, title: "Loan Disbursed", body: `UGX ${Number(ledger.amount).toLocaleString()} has been sent to your mobile money.`, type: "success" } });
    return;
  }
  await tx.loanApplication.updateMany({
    where: { id: application.id, status: "disbursing" },
    data: { status: "offered", acceptedAt: null, disbursementRef: event.uuid || event.reference, decisionNotes: "Mobile-money disbursement failed. The offer can be retried while still valid." },
  });
  await tx.notification.create({ data: { userId: ledger.userId, title: "Disbursement Failed", body: "We could not send your loan to mobile money. Your balance was not changed.", type: "warning" } });
}

/** Returns true when confirmed money could not be applied to any open repayment. */
async function settleRepayment(tx: Prisma.TransactionClient, ledger: Transaction, event: MarzPayWebhookEvent): Promise<boolean> {
  const agreedFee = ledger.customerFee ?? BigInt(0);
  const actualFee = ledger.providerFee ?? BigInt(0);
  const recoveredFee = agreedFee;
  const paymentAmount = Number(ledger.amount - agreedFee);
  // Prefer the repayment this collection was raised against; if that link was cleared
  // (for example after an earlier timeout), apply it to the borrower's open repayment.
  const repayment = await tx.repayment.findFirst({ where: { userId: ledger.userId, loanId: ledger.loanId!, pendingCollectionRef: event.reference } })
    ?? (event.isSuccess ? await tx.repayment.findFirst({ where: { userId: ledger.userId, loanId: ledger.loanId!, status: { not: "paid" } } }) : null);

  if (!event.isSuccess) {
    if (repayment && repayment.pendingCollectionRef === event.reference) {
      await tx.repayment.update({
        where: { id: repayment.id },
        data: {
          pendingCollectionRef: null,
          attempts: [...attemptsArray(repayment.attempts), { at: new Date().toISOString(), method: "mobile-money-collection", amount: paymentAmount, success: false, reason: "provider-declined-or-failed", reference: event.reference, provider_uuid: event.uuid }] as Prisma.InputJsonValue,
        },
      });
    }
    await tx.notification.create({ data: { userId: ledger.userId, title: "Payment Not Completed", body: "The mobile-money repayment was not completed. Your loan balance was not changed.", type: "warning" } });
    await onRepaymentOutcome(tx, ledger.userId, ledger.loanId!, false);
    return false;
  }

  const outstanding = repayment ? Number(repayment.total) - Number(repayment.amountPaid) : 0;
  if (!repayment || outstanding <= 0) {
    // Money was received but there is nothing open to apply it to: a possible refund case.
    await postSettlementJournal(tx, { ...ledger, allocation: null });
    await tx.transaction.update({ where: { id: ledger.id }, data: { reconciliationStatus: "reconciliation_required" } });
    await onLoanMoneyAdjusted(tx, ledger.userId, ledger.loanId, "repayment.unapplied");
    return true;
  }
  const application = await tx.loanApplication.findFirst({ where: { applicantId: ledger.userId, loanId: ledger.loanId! }, select: { interest: true, serviceFee: true } });
  const allocation: RepaymentAllocation = allocateRepayment({
    payment: paymentAmount,
    loanInterest: Number(application?.interest ?? 0),
    loanFees: Number(application?.serviceFee ?? 0),
    loanTotal: Number(repayment.total),
    paidBefore: Number(repayment.amountPaid),
  });
  await postSettlementJournal(tx, { ...ledger, allocation });
  const applied = Number(allocation.interest + allocation.principal + (allocation.fees ?? BigInt(0)));
  const newPaid = Number(repayment.amountPaid) + applied;
  const fullyPaid = newPaid >= Number(repayment.total);
  const receiptId = `RCPT-${event.reference.slice(0, 8).toUpperCase()}`;
  await tx.repayment.update({
    where: { id: repayment.id },
    data: {
      amountPaid: BigInt(newPaid),
      status: fullyPaid ? "paid" : repayment.status,
      receiptId,
      pendingCollectionRef: repayment.pendingCollectionRef === event.reference ? null : repayment.pendingCollectionRef,
      attempts: [...attemptsArray(repayment.attempts), { at: new Date().toISOString(), method: "mobile-money-collection", amount: Number(ledger.amount), loanCredit: paymentAmount, providerFee: Number(actualFee), recoveredFee: Number(recoveredFee), applied, interest: Number(allocation.interest), principal: Number(allocation.principal), loanFees: Number(allocation.fees ?? BigInt(0)), unapplied: Number(allocation.unapplied), success: true, reason: "provider-confirmed", reference: event.reference, provider_uuid: event.uuid, receipt_id: receiptId }] as Prisma.InputJsonValue,
    },
  });
  if (applied < paymentAmount) {
    // Overpayment: keep the excess visible for a refund decision instead of silently dropping it.
    await tx.transaction.update({ where: { id: ledger.id }, data: { reconciliationStatus: "reconciliation_required" } });
  }
  if (fullyPaid) {
    await tx.loanApplication.updateMany({ where: { applicantId: ledger.userId, loanId: ledger.loanId!, status: { not: "paid" } }, data: { status: "paid" } });
    // "Repaid on time" feeds the credit score: a payoff more than 7 days after the due
    // date still closes the loan but does not count as an on-time repayment.
    const onTime = Date.now() <= repayment.dueDate.getTime() + 7 * 86_400_000;
    if (onTime) await tx.user.update({ where: { id: ledger.userId }, data: { loansRepaid: { increment: 1 } } });
  }
  await tx.notification.create({
    data: {
      userId: ledger.userId,
      title: fullyPaid ? "Loan Repaid" : "Payment Received",
      body: fullyPaid ? `Your loan is fully paid. Receipt: ${receiptId}.` : `UGX ${paymentAmount.toLocaleString()} was received. Receipt: ${receiptId}.`,
      type: "success",
    },
  });
  await onRepaymentOutcome(tx, ledger.userId, ledger.loanId!, true);
  return applied < paymentAmount;
}

async function settleRefund(tx: Prisma.TransactionClient, ledger: Transaction, event: MarzPayWebhookEvent) {
  const refund = await refundForTransaction(tx, ledger.id);
  if (!refund) throw new Error("Refund transaction is not linked to a refund request");
  if (event.isSuccess) {
    await postSettlementJournal(tx, { ...ledger, refundSourceAccount: refund.sourceAccount });
    await tx.$executeRaw(Prisma.sql`UPDATE refund_requests SET status='completed', updated_at=CURRENT_TIMESTAMP WHERE id=${refund.id}::uuid`);
    await tx.notification.create({ data: { userId: refund.userId, title: "Refund Sent", body: `UGX ${Number(ledger.amount).toLocaleString()} has been refunded to your Mobile Money.`, type: "success" } });
    await onLoanMoneyAdjusted(tx, refund.userId, ledger.loanId, "refund.completed");
    // Once everything a payment held has been refunded and confirmed, it no longer needs
    // a person's attention in the reconciliation queue.
    await tx.$executeRaw(Prisma.sql`
      UPDATE transactions s SET reconciliation_status='refunded', reconciled_at=CURRENT_TIMESTAMP, updated_at=CURRENT_TIMESTAMP
      FROM refund_requests r
      WHERE r.id=${refund.id}::uuid AND s.id=r.source_transaction_id AND s.reconciliation_status='reconciliation_required'
        AND (SELECT COALESCE(SUM(e.amount),0) FROM journals j JOIN journal_entries e ON e.journal_id=j.id
             WHERE j.transaction_id=s.id AND e.direction='credit' AND e.account_code IN ('UNAPPLIED_CUSTOMER_FUNDS','LOAN_COLLECTIONS_SUSPENSE'))
          = (SELECT COALESCE(SUM(c.amount),0) FROM refund_requests c WHERE c.source_transaction_id=s.id AND c.status='completed')
    `);
    return;
  }
  await tx.$executeRaw(Prisma.sql`UPDATE refund_requests SET status='failed', failure_reason='Provider declined or failed the refund', updated_at=CURRENT_TIMESTAMP WHERE id=${refund.id}::uuid`);
}
