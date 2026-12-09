import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import prisma from "./prisma.js";
import { hashTerms } from "./tibapay-proposal.js";
import { signRequest, signingSecretValid } from "./tibapay-signing.js";
import { installmentView, readAgreementTerms, type FacilityState } from "./tibapay-facility.js";

type Tx = Prisma.TransactionClient;

interface BatchRow { id: string; status: string; approved_amount: bigint; total_settled: bigint; completed_at: Date | null; released_at: Date | null }
interface LegRow { reference: string | null; provider_transaction_id: string | null; status: string; settled_at: Date | null; amount: bigint }

function attempts(value: Prisma.JsonValue): Array<Record<string, unknown>> {
  if (!Array.isArray(value)) return [];
  return (value as unknown[]).filter((entry): entry is Record<string, unknown> => !!entry && typeof entry === "object" && !Array.isArray(entry));
}

function mask(reference: string | null): string | null {
  if (!reference) return null;
  return reference.length <= 4 ? "****" : "****" + reference.slice(-4);
}

/**
 * The authoritative view of one healthcare facility, computed from Kuula's own loan,
 * disbursement, repayment and transaction records. TibaPay displays this; it never
 * computes balances itself.
 */
export async function facilitySnapshot(tx: Tx, intakeId: string, now = new Date()) {
  const facility = await tx.tibaPayFacility.findUnique({ where: { intakeId }, include: { reservation: true } });
  if (!facility) return null;
  const terms = readAgreementTerms(facility.terms);
  const [application, link] = await Promise.all([
    tx.loanApplication.findUnique({ where: { id: facility.applicationId }, select: { status: true, loanId: true, agreementNumber: true } }),
    tx.tibaPayBorrowerLink.findUnique({ where: { userId: facility.userId }, select: { partnerRef: true } }),
  ]);
  const batches = await tx.$queryRaw<BatchRow[]>(Prisma.sql`
    SELECT id, status, approved_amount, total_settled, completed_at, released_at
    FROM disbursement_batches WHERE application_id=${facility.applicationId}::uuid LIMIT 1`);
  const batch = batches[0] ?? null;
  const legs = batch ? await tx.$queryRaw<LegRow[]>(Prisma.sql`
    SELECT reference, provider_transaction_id, status, settled_at, amount FROM disbursement_legs WHERE batch_id=${batch.id}::uuid ORDER BY sequence`) : [];
  const loanId = application?.loanId ?? null;
  const repayment = loanId ? await tx.repayment.findFirst({ where: { userId: facility.userId, loanId }, orderBy: { createdAt: "asc" } }) : null;
  const paid = repayment ? Number(repayment.amountPaid) : 0;
  const total = Number(facility.total);
  const view = installmentView(terms, facility.settledAt, paid, now);
  const payments = repayment ? attempts(repayment.attempts)
    .filter((entry) => entry.success === true && typeof entry.reference === "string")
    .map((entry) => ({
      reference: String(entry.reference),
      amount: Number(entry.loanCredit ?? entry.amount ?? 0),
      applied: Number(entry.applied ?? 0),
      unapplied: Number(entry.unapplied ?? 0),
      receipt: typeof entry.receipt_id === "string" ? entry.receipt_id : null,
      confirmedAt: typeof entry.at === "string" ? entry.at : null,
    })) : [];
  const pendingCollection = repayment?.pendingCollectionRef ?? null;
  const settledLeg = legs.filter((leg) => leg.status === "settled").at(-1) ?? null;

  return {
    contractVersion: 1,
    intakeId: facility.intakeId,
    billRef: facility.billRef,
    hospitalRef: facility.hospitalRef,
    partnerRef: link?.partnerRef ?? null,
    agreementNumber: application?.agreementNumber ?? null,
    agreementHash: facility.agreementHash,
    agreementVersion: facility.agreementVersion,
    lender: terms.lender,
    state: facility.state as FacilityState,
    loanStatus: application?.status ?? null,
    principal: Number(facility.principal),
    total,
    paid,
    // Kuula's repayment record is what is actually collected; it equals the agreed total.
    outstanding: ["active", "closed"].includes(facility.state) ? Math.max(0, (repayment ? Number(repayment.total) : total) - paid) : 0,
    overdueAmount: facility.state === "active" ? view.overdueAmount : 0,
    daysPastDue: facility.state === "active" ? view.daysPastDue : 0,
    installments: view.installments,
    nextDue: facility.state === "active" ? view.nextDue : null,
    offerExpiresAt: facility.offerExpiresAt.toISOString(),
    acceptedAt: facility.acceptedAt?.toISOString() ?? null,
    settledAt: facility.settledAt?.toISOString() ?? null,
    closedAt: facility.closedAt?.toISOString() ?? null,
    pendingRepayment: pendingCollection ? { reference: pendingCollection } : null,
    payments,
    settlement: {
      status: batch?.status ?? (facility.reservation?.state === "reserved" ? "capital_reserved" : "not_started"),
      amount: Number(facility.principal),
      settledAmount: batch ? Number(batch.total_settled) : 0,
      releasedAt: batch?.released_at?.toISOString() ?? null,
      settledAt: batch?.completed_at?.toISOString() ?? null,
      receiptNumber: batch?.status === "settled" && application?.agreementNumber ? "KHS-" + application.agreementNumber : null,
      providerReference: mask(settledLeg?.provider_transaction_id ?? settledLeg?.reference ?? null),
      destination: terms.disbursement.destinationMasked,
    },
    asOf: now.toISOString(),
  };
}

export type FacilitySnapshot = NonNullable<Awaited<ReturnType<typeof facilitySnapshot>>>;

function snapshotHash(snapshot: FacilitySnapshot): string {
  const { asOf: _asOf, ...stable } = snapshot;
  return hashTerms(stable);
}

/**
 * Append one versioned event in the caller's transaction.
 *
 * Lock first, write once: a second UPDATE of a row already updated in this transaction
 * makes PostgreSQL re-check its foreign keys (FOR KEY SHARE on loan_applications), which
 * deadlocks against a settlement that holds the loan row and waits for this facility.
 */
export async function emitFacilityEvent(tx: Tx, intakeId: string, eventType: string, now = new Date()): Promise<void> {
  const rows = await tx.$queryRaw<Array<{ event_version: number }>>(Prisma.sql`
    SELECT event_version FROM tibapay_facilities WHERE intake_id=${intakeId}::uuid FOR UPDATE`);
  if (!rows[0]) throw new Error("Healthcare facility missing for outbox event");
  const version = rows[0].event_version + 1;
  const snapshot = await facilitySnapshot(tx, intakeId, now);
  if (!snapshot) throw new Error("Healthcare facility snapshot unavailable");
  const id = randomUUID();
  await tx.tibaPayOutboxEvent.create({
    data: {
      id,
      aggregateId: intakeId,
      aggregateVersion: version,
      eventType,
      payload: { eventId: id, type: eventType, version, occurredAt: now.toISOString(), snapshot } as unknown as Prisma.InputJsonValue,
    },
  });
  await tx.$executeRaw(Prisma.sql`UPDATE tibapay_facilities SET event_version=${version}, last_snapshot_hash=${snapshotHash(snapshot)} WHERE intake_id=${intakeId}::uuid`);
}

async function facilityForApplication(tx: Tx, applicationId: string) {
  return tx.tibaPayFacility.findUnique({ where: { applicationId }, select: { intakeId: true, state: true } });
}

/** Called inside the MarzPay settlement transaction when a payout leg reaches a final state. */
export async function onDisbursementOutcome(tx: Tx, applicationId: string, outcome: "settled" | "partially_settled" | "failed"): Promise<void> {
  const facility = await facilityForApplication(tx, applicationId);
  if (!facility) return;
  if (outcome === "settled") {
    await tx.$executeRaw(Prisma.sql`UPDATE tibapay_facilities SET state='active', settled_at=COALESCE(settled_at, CURRENT_TIMESTAMP) WHERE intake_id=${facility.intakeId}::uuid AND state='disbursing'`);
    await tx.tibaPayHealthcareIntake.update({ where: { id: facility.intakeId }, data: { status: "financed" } });
    await tx.partnerFinancingRequest.updateMany({ where: { loanApplicationId: applicationId }, data: { status: "active" } });
    await emitFacilityEvent(tx, facility.intakeId, "settlement.confirmed");
    return;
  }
  await emitFacilityEvent(tx, facility.intakeId, outcome === "failed" ? "settlement.failed" : "settlement.partial");
}

/** Called inside the repayment settlement transaction for confirmed collections. */
export async function onRepaymentOutcome(tx: Tx, userId: string, loanId: string, success: boolean): Promise<void> {
  const application = await tx.loanApplication.findFirst({ where: { applicantId: userId, loanId }, select: { id: true, status: true } });
  if (!application) return;
  const facility = await facilityForApplication(tx, application.id);
  if (!facility) return;
  if (success && application.status === "paid") {
    await tx.$executeRaw(Prisma.sql`UPDATE tibapay_facilities SET state='closed', closed_at=CURRENT_TIMESTAMP WHERE intake_id=${facility.intakeId}::uuid AND state='active'`);
    await tx.partnerFinancingRequest.updateMany({ where: { loanApplicationId: application.id }, data: { status: "closed" } });
    await emitFacilityEvent(tx, facility.intakeId, "loan.closed");
    return;
  }
  await emitFacilityEvent(tx, facility.intakeId, success ? "repayment.confirmed" : "repayment.failed");
}

/** Called when a refund linked to a healthcare loan payment completes or a payment is reversed. */
export async function onLoanMoneyAdjusted(tx: Tx, userId: string, loanId: string | null, eventType: "refund.completed" | "repayment.reversed" | "repayment.unapplied"): Promise<void> {
  if (!loanId) return;
  const application = await tx.loanApplication.findFirst({ where: { applicantId: userId, loanId }, select: { id: true } });
  if (!application) return;
  const facility = await facilityForApplication(tx, application.id);
  if (facility) await emitFacilityEvent(tx, facility.intakeId, eventType);
}

// ---------------------------------------------------------------------------
// Delivery worker
// ---------------------------------------------------------------------------

const EVENTS_PATH = "/api/integrations/kuula/events";
const PRODUCTION_ORIGIN = "https://api.tibapayapp.com";
const MAX_BACKOFF_MS = 6 * 60 * 60 * 1000;

export function eventsEndpoint(env: NodeJS.ProcessEnv = process.env): URL | null {
  if (env.TIBAPAY_EVENTS_ENABLED !== "true") return null;
  let origin: URL;
  try { origin = new URL(env.TIBAPAY_EVENTS_ORIGIN || ""); } catch { return null; }
  if (origin.username || origin.password || origin.pathname !== "/" || origin.search || origin.hash) return null;
  const production = env.NODE_ENV === "production";
  if (production ? origin.origin !== PRODUCTION_ORIGIN : !(origin.origin === PRODUCTION_ORIGIN || /^http:\/\/127\.0\.0\.1:\d+$/.test(origin.origin))) return null;
  if (!signingSecretValid(env.TIBAPAY_EVENTS_SIGNING_SECRET)) return null;
  if (env.TIBAPAY_EVENTS_SIGNING_SECRET === env.TIBAPAY_REQUEST_SIGNING_SECRET) return null;
  return new URL(EVENTS_PATH, origin);
}

export function backoffMs(attempt: number, env: NodeJS.ProcessEnv = process.env): number {
  const testBase = Number(env.TIBAPAY_OUTBOX_BACKOFF_BASE_MS);
  const base = env.NODE_ENV === "test" && Number.isInteger(testBase) && testBase >= 100 ? testBase : 30_000;
  return Math.min(MAX_BACKOFF_MS, base * 2 ** Math.max(0, attempt - 1));
}

/** Delivers the oldest undelivered event of each facility, in version order. */
export async function deliverPendingEvents(options: { env?: NodeJS.ProcessEnv; request?: typeof fetch; limit?: number; now?: Date } = {}): Promise<{ delivered: number; failed: number; skipped: boolean }> {
  const env = options.env ?? process.env;
  const endpoint = eventsEndpoint(env);
  if (!endpoint) return { delivered: 0, failed: 0, skipped: true };
  const request = options.request ?? fetch;
  const now = options.now ?? new Date();
  const candidates = await prisma.$queryRaw<Array<{ id: string; payload: unknown; attempts: number }>>(Prisma.sql`
    SELECT DISTINCT ON (e.aggregate_id) e.id, e.payload, e.attempts
    FROM tibapay_outbox_events e
    WHERE e.delivered_at IS NULL
    ORDER BY e.aggregate_id, e.aggregate_version ASC
    LIMIT ${options.limit ?? 50}`);
  let delivered = 0, failed = 0;
  for (const event of candidates) {
    const due = await prisma.tibaPayOutboxEvent.findFirst({ where: { id: event.id, deliveredAt: null, nextAttemptAt: { lte: now } }, select: { id: true } });
    if (!due) continue;
    const body = JSON.stringify(event.payload);
    const signed = signRequest(env.TIBAPAY_EVENTS_SIGNING_SECRET!, { method: "POST", path: EVENTS_PATH, body });
    let error: string | null = null;
    try {
      const response = await request(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Kuula-Timestamp": signed.timestamp,
          "X-Kuula-Nonce": signed.nonce,
          "X-Kuula-Signature": signed.signature,
        },
        body,
        redirect: "error",
        signal: AbortSignal.timeout(8000),
      });
      const reply = await response.json().catch(() => null) as { received?: boolean; eventId?: string } | null;
      if (!response.ok || reply?.received !== true || reply.eventId !== event.id) error = "HTTP " + response.status;
    } catch (cause) {
      error = cause instanceof Error ? cause.name : "delivery failed";
    }
    if (!error) {
      await prisma.tibaPayOutboxEvent.update({ where: { id: event.id }, data: { deliveredAt: new Date(), attempts: { increment: 1 }, lastError: null } });
      delivered += 1;
    } else {
      const attempt = event.attempts + 1;
      await prisma.tibaPayOutboxEvent.update({ where: { id: event.id }, data: { attempts: attempt, lastError: error.slice(0, 300), nextAttemptAt: new Date(Date.now() + backoffMs(attempt)) } });
      failed += 1;
    }
  }
  return { delivered, failed, skipped: false };
}

/**
 * Keeps TibaPay's view current without waiting for a payment: offers that lapse, and
 * installments that become due or overdue, produce a new snapshot event only when the
 * authoritative view actually changed.
 */
export async function refreshFacilitySnapshots(now = new Date()): Promise<number> {
  await prisma.$executeRaw(Prisma.sql`DELETE FROM tibapay_request_nonces WHERE seen_at < CURRENT_TIMESTAMP - interval '1 day'`);
  const lapsed = await prisma.tibaPayFacility.findMany({ where: { state: "offered", offerExpiresAt: { lte: now } }, select: { intakeId: true, applicationId: true, proposalId: true }, take: 200 });
  let emitted = 0;
  for (const offer of lapsed) {
    await prisma.$transaction(async (tx) => {
      const changed = await tx.$executeRaw(Prisma.sql`UPDATE tibapay_facilities SET state='expired' WHERE intake_id=${offer.intakeId}::uuid AND state='offered' AND offer_expires_at <= ${now}`);
      if (changed !== 1) return;
      await tx.loanApplication.updateMany({ where: { id: offer.applicationId, status: "offered", acceptedAt: null }, data: { status: "expired", decisionNotes: "Healthcare offer expired before acceptance." } });
      await tx.partnerFinancingRequest.updateMany({ where: { loanApplicationId: offer.applicationId }, data: { status: "expired" } });
      await tx.tibaPayHealthcareIntake.update({ where: { id: offer.intakeId }, data: { status: "withdrawn" } });
      await emitFacilityEvent(tx, offer.intakeId, "offer.expired", now);
      emitted += 1;
    });
  }
  const active = await prisma.tibaPayFacility.findMany({ where: { state: { in: ["active", "disbursing", "reserved"] } }, select: { intakeId: true, lastSnapshotHash: true }, take: 1000 });
  for (const row of active) {
    const snapshot = await facilitySnapshot(prisma as unknown as Tx, row.intakeId, now);
    if (!snapshot || snapshotHash(snapshot) === row.lastSnapshotHash) continue;
    await prisma.$transaction(async (tx) => { await emitFacilityEvent(tx, row.intakeId, snapshot.overdueAmount > 0 ? "installment.overdue" : "facility.updated", now); });
    emitted += 1;
  }
  return emitted;
}

export function startTibaPayOutboxWorker(): () => void {
  if (process.env.NODE_ENV === "test" && process.env.ENABLE_TIBAPAY_OUTBOX_WORKER !== "true") return () => {};
  let busy = false, stopped = false, ticks = 0;
  const tick = async () => {
    if (busy || stopped) return;
    busy = true;
    try {
      // Safe with several replicas: versions are serialized by the facility row update
      // and TibaPay deduplicates deliveries by event id.
      if (ticks % 60 === 0 || process.env.NODE_ENV === "test") await refreshFacilitySnapshots();
      await deliverPendingEvents();
      ticks += 1;
    } catch (error) {
      console.error(JSON.stringify({ event: "tibapay.outbox_tick_failed", error: error instanceof Error ? error.message : "unknown" }));
    } finally { busy = false; }
  };
  void tick();
  // Tests may shorten the cadence; production always uses one minute.
  const testInterval = Number(process.env.TIBAPAY_OUTBOX_INTERVAL_MS);
  const interval = process.env.NODE_ENV === "test" && Number.isInteger(testInterval) && testInterval >= 200 ? testInterval : 60_000;
  const timer = setInterval(() => void tick(), interval);
  timer.unref?.();
  return () => { stopped = true; clearInterval(timer); };
}
