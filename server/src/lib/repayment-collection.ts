import { Prisma } from "@prisma/client";
import prisma from "./prisma.js";
import { AppError } from "../middleware/error-handler.js";
import { collectionQuote, customerPaidFees } from "./payment-fees.js";
import { writeAuditEvent } from "./audit.js";
import {
  buildMarzPayWebhookUrl,
  collectMoney,
  createPaymentReference,
  marzPayConfigured,
  normalizeMarzPayAmount,
  normalizeUgandaMobileMoneyPhone,
} from "./marzpay.js";

/**
 * Mobile-money repayment initiation, shared by the Kuula app and the TibaPay partner
 * channel so both use the same claim, ledger, provider and uncertain-outcome rules.
 */
export interface RepaymentCollectionInput {
  userId: string;
  /** Restricts collection to one loan (partner channel); the app pays the oldest open repayment. */
  loanId?: string;
  amount?: unknown;
  feeConsent?: { policyVersion?: unknown; totalDebit?: unknown } | undefined;
  /** Caller-chosen provider reference, used to make partner retries idempotent. */
  reference?: string;
}
export interface RepaymentCollectionResult { status: number; reference?: string; body: Record<string, unknown> }

export function providerCallbackUrl(): string {
  if (!marzPayConfigured()) throw new AppError("Mobile-money payments are not configured", 503);
  try {
    return buildMarzPayWebhookUrl();
  } catch (error) {
    throw new AppError(error instanceof Error ? error.message : "Payment callback is not configured", 503);
  }
}

export function providerPhone(phone: string | null): string {
  try {
    return normalizeUgandaMobileMoneyPhone(phone || "");
  } catch (error) {
    throw new AppError(error instanceof Error ? error.message : "Invalid mobile-money phone", 422);
  }
}

export function providerAmount(amount: number): number {
  try {
    return normalizeMarzPayAmount(amount);
  } catch (error) {
    throw new AppError(error instanceof Error ? error.message : "Invalid mobile-money amount", 400);
  }
}

function jsonAttempts(value: Prisma.JsonValue): Prisma.JsonArray {
  return Array.isArray(value) ? value as Prisma.JsonArray : [];
}

export async function initiateRepaymentCollection(input: RepaymentCollectionInput): Promise<RepaymentCollectionResult> {
  const userId = input.userId;
  const repayment = await prisma.repayment.findFirst({
    where: { userId, status: { not: "paid" }, ...(input.loanId ? { loanId: input.loanId } : {}) },
    orderBy: { dueDate: "asc" },
  });
  if (!repayment) {
    return { status: 200, body: { repayment: null, attempt: { success: false, reason: "no-active-loan" }, isPending: false, isPartial: false } };
  }
  if (repayment.pendingCollectionRef) throw new AppError("A mobile-money repayment is already pending", 409);

  const outstanding = Number(repayment.total) - Number(repayment.amountPaid);
  const requested = input.amount === undefined ? outstanding : Math.round(Number(input.amount));
  if (!Number.isFinite(requested) || requested <= 0 || requested > outstanding) {
    throw new AppError("Payment amount must be positive and cannot exceed the outstanding balance", 400);
  }

  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user || user.deletedAt) throw new AppError("User not found", 404);
  if (!user.phoneVerified) throw new AppError("Verify your phone before making a repayment", 403);

  const phone = providerPhone(user.phone);
  const application = await prisma.loanApplication.findFirst({ where: { applicantId: userId, loanId: repayment.loanId }, include: { agreementAcceptance: true } });
  const customerPaysFee = Boolean(customerPaidFees(application?.agreementAcceptance?.termsSnapshot));
  let paymentQuote;
  try { paymentQuote = collectionQuote(requested, customerPaysFee); }
  catch (error) { throw new AppError(error instanceof Error ? error.message : "Payment quote unavailable", 400); }
  if ((customerPaysFee || input.feeConsent) && (input.feeConsent?.policyVersion !== paymentQuote.policyVersion || input.feeConsent?.totalDebit !== paymentQuote.totalDebit)) throw new AppError("Review and confirm the total to be deducted from your phone before paying", 409);
  const amount = providerAmount(paymentQuote.totalDebit);
  const callbackUrl = providerCallbackUrl();
  const reference = input.reference ?? createPaymentReference();
  const attempts = jsonAttempts(repayment.attempts);

  await prisma.$transaction(async (tx) => {
    const claim = await tx.repayment.updateMany({
      where: { id: repayment.id, status: { not: "paid" }, pendingCollectionRef: null },
      data: {
        pendingCollectionRef: reference,
        attempts: [...attempts, { at: new Date().toISOString(), method: "mobile-money-collection", amount, success: false, reason: "request-created", reference }] as Prisma.InputJsonValue,
      },
    });
    if (claim.count !== 1) throw new AppError("A mobile-money repayment is already pending", 409);
    await tx.transaction.create({
      data: {
        userId,
        loanId: repayment.loanId,
        type: "loan_payment",
        amount: BigInt(amount),
        customerFee: BigInt(paymentQuote.customerFee),
        status: "pending",
        reference,
        provider: "marzpay",
        providerStatus: "initiating",
        reconciliationStatus: "unreconciled",
      },
    });
  });

  const result = await collectMoney({ phone, amount, reference, description: `Kuula repayment ${repayment.loanId}`, callbackUrl });
  if (result.outcome === "unknown") {
    // MarzPay may have sent the prompt. Keep the collection open so the callback or a
    // status lookup can still credit the loan if the customer approves it.
    await prisma.transaction.update({
      where: { reference },
      data: { providerStatus: "unknown", providerPayload: result.raw as Prisma.InputJsonValue, reconciliationStatus: "awaiting_provider" },
    });
    return { status: 202, reference, body: {
      repayment: { ...repayment, total: Number(repayment.total), amountPaid: Number(repayment.amountPaid), amount_paid: Number(repayment.amountPaid) },
      attempt: { success: false, reason: "confirming-with-provider" },
      isPending: true,
      isPartial: requested < outstanding,
      paymentQuote,
      reference,
      uuid: null,
      message: "We are confirming this payment with Mobile Money. Do not pay again; your balance updates as soon as it is confirmed.",
    } };
  }
  if (!result.accepted) {
    const currentRepayment = await prisma.repayment.findUniqueOrThrow({ where: { id: repayment.id } });
    await prisma.$transaction([
      prisma.transaction.update({
        where: { reference },
        data: {
          status: "failed",
          providerStatus: result.status,
          transactionId: result.uuid || null,
          providerPayload: result.raw as Prisma.InputJsonValue,
          reconciliationStatus: "reconciliation_required",
        },
      }),
      prisma.repayment.update({
        where: { id: repayment.id },
        data: {
          pendingCollectionRef: null,
          attempts: [...jsonAttempts(currentRepayment.attempts), { at: new Date().toISOString(), method: "mobile-money-collection", amount, success: false, reason: "provider-request-rejected", reference, detail: result.message }] as Prisma.InputJsonValue,
        },
      }),
    ]);
    throw new AppError(`Mobile-money collection was not accepted: ${result.message}`, 502);
  }

  await prisma.transaction.update({
    where: { reference },
    data: { providerStatus: result.status || "processing", transactionId: result.uuid || null, providerPayload: result.raw as Prisma.InputJsonValue },
  });
  await writeAuditEvent({
    actorId: userId,
    subjectUserId: userId,
    action: "loan.repayment_requested",
    resourceType: "transaction",
    resourceId: reference,
    metadata: { loanId: repayment.loanId, amount, loanCredit: requested, customerFee: paymentQuote.customerFee },
  });

  return { status: 200, reference, body: {
    repayment: { ...repayment, total: Number(repayment.total), amountPaid: Number(repayment.amountPaid), amount_paid: Number(repayment.amountPaid) },
    attempt: { success: false, reason: "pending-customer-approval" },
    isPending: true,
    isPartial: requested < outstanding,
      paymentQuote,
    amount,
    reference,
    uuid: result.uuid,
    message: "Approve the mobile-money prompt on your phone to complete the repayment.",
  } };
}
