import { Router, Request, Response, NextFunction } from "express";
import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import prisma from "../lib/prisma.js";
import { authenticateToken, hasPermission, requirePermissions } from "../middleware/auth.js";
import { AppError } from "../middleware/error-handler.js";
import { getMarzPayAvailableBalanceUgx } from "../lib/marzpay.js";
import { cancelUnpaidPayout, dispatchNextDisbursementLeg } from "../lib/disbursements.js";
import {
  OPEN_FACILITY_STATES, assertApplicationMatchesAgreement, originationConfig, rationale,
  readAgreementTerms, requireSettlement, settlementEnabled, uuidParam,
} from "../lib/tibapay-facility.js";
import {
  agreedDestination, committedOutflows, healthcareExposure, involvedHealthcareStaff, lockTreasury,
  planHospitalPayout, requiredFundsFor, verifiedHospitalDestination,
} from "../lib/tibapay-treasury.js";
import { emitFacilityEvent, facilitySnapshot } from "../lib/tibapay-outbox.js";
import { releaseOffsetsForBatch } from "../lib/tibapay-hospital-ops.js";

type Tx = Prisma.TransactionClient;
const router = Router();
router.use(authenticateToken);
router.use((_req: Request, res: Response, next: NextFunction) => {
  res.set("Cache-Control", "no-store");
  try { originationConfig(); } catch {
    res.status(404).json({ error: "Healthcare financing is not activated" });
    return;
  }
  next();
});

function canView(req: Request) {
  const role = req.user!.role;
  return ["report.view", "loan.review", "disbursement.release", "reconciliation.manage"].some((permission) => hasPermission(role, permission as never));
}

router.get("/", async (req: Request, res: Response) => {
  if (!canView(req)) throw new AppError("Insufficient permissions", 403);
  const state = typeof req.query.state === "string" && req.query.state ? req.query.state : null;
  const search = typeof req.query.q === "string" ? req.query.q.trim().slice(0, 100) : "";
  const rows = await prisma.tibaPayFacility.findMany({
    where: {
      ...(state ? { state } : {}),
      ...(search ? { OR: [{ billRef: { contains: search } }, { hospitalRef: { contains: search } }] } : {}),
    },
    include: { reservation: true },
    orderBy: { updatedAt: "desc" },
    take: 200,
  });
  const snapshots = await Promise.all(rows.map((row) => facilitySnapshot(prisma as unknown as Tx, row.intakeId)));
  res.json({
    facilities: rows.map((row, index) => ({
      intakeId: row.intakeId,
      billRef: row.billRef,
      hospitalRef: row.hospitalRef,
      state: row.state,
      principal: Number(row.principal),
      total: Number(row.total),
      offeredAt: row.offeredAt,
      acceptedAt: row.acceptedAt,
      settledAt: row.settledAt,
      reservation: row.reservation ? { state: row.reservation.state, amount: Number(row.reservation.amount), reservedBy: row.reservation.reservedBy, reservedAt: row.reservation.reservedAt } : null,
      snapshot: snapshots[index],
    })),
    settlementEnabled: settlementEnabled(),
  });
});

/** Portfolio figures computed only from Kuula's ledger-backed records. */
router.get("/portfolio", async (req: Request, res: Response) => {
  if (!canView(req)) throw new AppError("Insufficient permissions", 403);
  const config = originationConfig();
  const [byState, exposure, committed, balance, reservations, undelivered, attention, unapplied] = await Promise.all([
    prisma.$queryRaw<Array<{ state: string; count: bigint; principal: bigint }>>(Prisma.sql`SELECT state, count(*)::bigint AS count, COALESCE(SUM(principal),0)::bigint AS principal FROM tibapay_facilities GROUP BY state`),
    healthcareExposure(prisma as unknown as Tx),
    committedOutflows(prisma as unknown as Tx),
    getMarzPayAvailableBalanceUgx().catch(() => null),
    prisma.$queryRaw<Array<{ state: string; count: bigint; amount: bigint }>>(Prisma.sql`SELECT state, count(*)::bigint AS count, COALESCE(SUM(amount),0)::bigint AS amount FROM tibapay_capital_reservations GROUP BY state`),
    prisma.tibaPayOutboxEvent.count({ where: { deliveredAt: null, attempts: { gte: 3 } } }),
    prisma.$queryRaw<Array<{ count: bigint }>>(Prisma.sql`SELECT count(*)::bigint AS count FROM disbursement_batches b JOIN tibapay_facilities f ON f.application_id=b.application_id WHERE b.status IN ('failed','attention_required')`),
    prisma.$queryRaw<Array<{ count: bigint }>>(Prisma.sql`
      SELECT count(*)::bigint AS count FROM transactions t
      JOIN loan_applications a ON a.loan_id=t.loan_id AND a.applicant_id=t.user_id
      JOIN tibapay_facilities f ON f.application_id=a.id
      WHERE t.reconciliation_status='reconciliation_required'`),
  ]);
  const active = await prisma.tibaPayFacility.findMany({ where: { state: { in: ["active", "closed"] } }, select: { intakeId: true } });
  let outstanding = 0, collected = 0, par1 = 0, par30 = 0, overdue = 0;
  for (const row of active) {
    const snapshot = await facilitySnapshot(prisma as unknown as Tx, row.intakeId);
    if (!snapshot) continue;
    collected += snapshot.paid;
    if (snapshot.state !== "active") continue;
    outstanding += snapshot.outstanding;
    overdue += snapshot.overdueAmount;
    if (snapshot.daysPastDue >= 1) par1 += snapshot.outstanding;
    if (snapshot.daysPastDue >= 30) par30 += snapshot.outstanding;
  }
  res.json({
    asOf: new Date().toISOString(),
    policyVersion: config.policy.version,
    byState: byState.map((row) => ({ state: row.state, count: Number(row.count), principal: Number(row.principal) })),
    capital: {
      portfolioCap: config.portfolioCap,
      healthcareExposure: exposure,
      capRemaining: Math.max(0, config.portfolioCap - exposure),
      walletAvailable: balance,
      committedOutflows: committed.committed,
      freeLiquidity: balance === null ? null : balance - committed.committed,
      reservations: reservations.map((row) => ({ state: row.state, count: Number(row.count), amount: Number(row.amount) })),
    },
    performance: {
      outstanding, collected, overdue,
      portfolioAtRisk1: outstanding ? par1 / outstanding : 0,
      portfolioAtRisk30: outstanding ? par30 / outstanding : 0,
    },
    exceptions: { undeliveredEvents: undelivered, payoutsNeedingAttention: Number(attention[0]?.count ?? 0), paymentsNeedingReconciliation: Number(unapplied[0]?.count ?? 0) },
    settlementEnabled: settlementEnabled(),
  });
});

router.get("/outbox", requirePermissions("reconciliation.manage"), async (_req: Request, res: Response) => {
  const rows = await prisma.tibaPayOutboxEvent.findMany({ where: { deliveredAt: null }, orderBy: { sequence: "asc" }, take: 200, select: { id: true, aggregateId: true, aggregateVersion: true, eventType: true, attempts: true, nextAttemptAt: true, lastError: true, createdAt: true } });
  res.json({ events: rows });
});

router.post("/outbox/:id/retry", requirePermissions("reconciliation.manage"), async (req: Request, res: Response) => {
  const id = uuidParam(req.params.id, "event");
  const changed = await prisma.tibaPayOutboxEvent.updateMany({ where: { id, deliveredAt: null }, data: { nextAttemptAt: new Date() } });
  if (changed.count !== 1) throw new AppError("Undelivered event not found", 404);
  res.json({ queued: true });
});

router.get("/:intakeId", async (req: Request, res: Response) => {
  if (!canView(req)) throw new AppError("Insufficient permissions", 403);
  const intakeId = uuidParam(req.params.intakeId, "facility");
  const facility = await prisma.tibaPayFacility.findUnique({ where: { intakeId }, include: { reservation: true } });
  if (!facility) throw new AppError("Healthcare facility not found", 404);
  const [snapshot, history] = await Promise.all([
    facilitySnapshot(prisma as unknown as Tx, intakeId),
    prisma.auditEvent.findMany({ where: { OR: [{ resourceId: intakeId }, { resourceId: facility.applicationId }] }, orderBy: { createdAt: "asc" }, take: 200, select: { action: true, actorId: true, createdAt: true, metadata: true } }),
  ]);
  res.json({ snapshot, agreement: { terms: facility.terms, agreementHash: facility.agreementHash, agreementVersion: facility.agreementVersion }, reservation: facility.reservation, history });
});

async function assertIndependent(tx: Tx, intakeId: string, borrowerId: string, actorId: string, alsoExclude: Array<string | null | undefined> = []) {
  if (actorId === borrowerId) throw new AppError("Segregation of duties: a borrower cannot move their own loan funds", 403);
  const involved = await involvedHealthcareStaff(tx, intakeId);
  if (involved.has(actorId)) throw new AppError("Segregation of duties: someone who reviewed or approved this loan cannot commit or release its funds", 403);
  if (alsoExclude.includes(actorId)) throw new AppError("Segregation of duties: a second finance officer must perform this step", 403);
}

/** Step 13: atomically reserve verified wallet capital and plan the hospital payout. */
router.post("/:intakeId/reserve", requirePermissions("disbursement.release"), async (req: Request, res: Response) => {
  const config = originationConfig();
  const intakeId = uuidParam(req.params.intakeId, "facility");
  const actor = req.user!.userId;
  const note = rationale(req.body?.note);
  const balance = await getMarzPayAvailableBalanceUgx();
  if (balance === null) throw new AppError("MarzPay's wallet balance could not be read, so capital cannot be reserved safely", 503);

  const result = await prisma.$transaction(async (tx) => {
    await lockTreasury(tx);
    const facility = await tx.tibaPayFacility.findUnique({ where: { intakeId } });
    if (!facility) throw new AppError("Healthcare facility not found", 404);
    if (facility.state !== "accepted") throw new AppError("Only a signed, unfunded agreement can have capital reserved", 409);
    await assertIndependent(tx, intakeId, facility.userId, actor);
    const application = await tx.loanApplication.findUnique({ where: { id: facility.applicationId }, include: { agreementAcceptance: true, applicant: { select: { kycVerified: true } } } });
    if (!application || application.status !== "approved" || !application.loanId || !application.agreementAcceptance) throw new AppError("The signed loan record is incomplete", 409);
    if (application.agreementAcceptance.agreementHash !== facility.agreementHash) throw new AppError("The signed agreement does not match the facility", 409);
    if (!application.applicant.kycVerified) throw new AppError("The borrower's identity is no longer verified", 422);
    const terms = readAgreementTerms(facility.terms);
    assertApplicationMatchesAgreement(terms, application);

    const exposure = await healthcareExposure(tx);
    if (exposure + Number(facility.principal) > config.portfolioCap) throw new AppError("The approved healthcare portfolio limit is fully committed", 409);
    const committed = await committedOutflows(tx);
    const profile = await verifiedHospitalDestination(tx, agreedDestination(facility.hospitalRef, facility.terms));
    const plan = await planHospitalPayout(tx, { applicationId: application.id, userId: facility.userId, loanId: application.loanId, amount: Number(facility.principal), discount: Number(facility.discountAmount), hospitalRef: facility.hospitalRef, profile, maxPerTransaction: config.policy.maxPrincipal });
    const free = balance - committed.committed;
    if (free < plan.requiredFunds) {
      throw new AppError(`Insufficient verified capital: UGX ${Math.max(0, free).toLocaleString()} free after committed payouts, UGX ${plan.requiredFunds.toLocaleString()} required including provider charges`, 409);
    }
    const snapshot = { walletAvailable: balance, committedOutflows: committed.committed, pendingBatches: committed.batches, healthcareExposure: exposure, portfolioCap: config.portfolioCap, requiredFunds: plan.requiredFunds, observedAt: new Date().toISOString() };
    await tx.tibaPayCapitalReservation.create({ data: { id: randomUUID(), intakeId, amount: facility.principal, requiredFunds: BigInt(plan.requiredFunds), liquiditySnapshot: snapshot, reservedBy: actor, batchId: plan.batchId } });
    await tx.tibaPayFacility.update({ where: { intakeId }, data: { state: "reserved" } });
    await tx.loanApplication.update({ where: { id: application.id }, data: { status: "disbursing" } });
    await tx.partnerFinancingRequest.update({ where: { id: facility.partnerRequestId }, data: { status: "disbursing" } });
    await tx.auditEvent.create({ data: { actorId: actor, subjectUserId: facility.userId, action: "tibapay.capital_reserved", resourceType: "tibapay_intake", resourceId: intakeId, metadata: { ...snapshot, batchId: plan.batchId, legs: plan.legs, hospitalDiscount: plan.discount, recourseOffset: plan.recourseOffset, note } } });
    await emitFacilityEvent(tx, intakeId, "capital.reserved");
    return { batchId: plan.batchId, requiredFunds: plan.requiredFunds, legs: plan.legs, hospitalDiscount: plan.discount, recourseOffset: plan.recourseOffset };
  });
  res.json({ reserved: true, ...result });
});

/** Steps 14–15: a different finance officer re-verifies everything and releases the payout. */
router.post("/:intakeId/release", requirePermissions("disbursement.release"), async (req: Request, res: Response) => {
  const config = requireSettlement();
  const intakeId = uuidParam(req.params.intakeId, "facility");
  const actor = req.user!.userId;
  const note = rationale(req.body?.note);
  const balance = await getMarzPayAvailableBalanceUgx();
  if (balance === null) throw new AppError("MarzPay's wallet balance could not be read, so the payout cannot be released safely", 503);

  const released = await prisma.$transaction(async (tx) => {
    await lockTreasury(tx);
    const facility = await tx.tibaPayFacility.findUnique({ where: { intakeId }, include: { reservation: true } });
    if (!facility || !facility.reservation) throw new AppError("Healthcare facility not found", 404);
    if (facility.state !== "reserved" || facility.reservation.state !== "reserved" || !facility.reservation.batchId) throw new AppError("Only reserved capital can be released", 409);
    await assertIndependent(tx, intakeId, facility.userId, actor, [facility.reservation.reservedBy]);
    const application = await tx.loanApplication.findUnique({ where: { id: facility.applicationId }, include: { agreementAcceptance: true, applicant: { select: { kycVerified: true, deletedAt: true } } } });
    if (!application || application.status !== "disbursing" || !application.agreementAcceptance || application.agreementAcceptance.agreementHash !== facility.agreementHash) throw new AppError("The signed loan record no longer matches", 409);
    if (!application.applicant.kycVerified || application.applicant.deletedAt) throw new AppError("The borrower's identity is no longer verified", 422);
    const terms = readAgreementTerms(application.agreementAcceptance.termsSnapshot);
    assertApplicationMatchesAgreement(terms, application);
    const profile = await verifiedHospitalDestination(tx, agreedDestination(facility.hospitalRef, facility.terms));
    const batches = await tx.$queryRaw<Array<{ id: string; status: string; approved_amount: bigint; beneficiary_reference: string; network: string }>>(Prisma.sql`
      SELECT id, status, approved_amount, beneficiary_reference, network FROM disbursement_batches WHERE id=${facility.reservation.batchId}::uuid FOR UPDATE`);
    const batch = batches[0];
    if (!batch || batch.status !== "awaiting_release" || Number(batch.approved_amount) !== terms.principal || batch.beneficiary_reference !== profile.beneficiary_reference || batch.network !== profile.network) {
      throw new AppError("The planned payout no longer matches the verified hospital account or signed amount", 409);
    }
    const legs = await tx.$queryRaw<Array<{ amount: bigint; merchant_discount: bigint; recourse_offset: bigint; status: string }>>(Prisma.sql`SELECT amount, merchant_discount, recourse_offset, status FROM disbursement_legs WHERE batch_id=${batch.id}::uuid ORDER BY sequence`);
    const discount = legs.reduce((sum, leg) => sum + Number(leg.merchant_discount), 0);
    if (legs.some((leg) => leg.status !== "planned") || discount !== Number(facility.discountAmount) ||
        legs.reduce((sum, leg) => sum + Number(leg.amount) + Number(leg.merchant_discount) + Number(leg.recourse_offset), 0) !== terms.principal) throw new AppError("Payout legs were modified", 409);
    if (legs.some((leg) => Number(leg.amount) > config.policy.maxPrincipal)) throw new AppError("A payout leg exceeds the per-transaction limit", 409);
    const required = requiredFundsFor(legs.map((leg) => Number(leg.amount)));
    const committed = await committedOutflows(tx);
    // Committed outflows include this batch; free funds must still cover it.
    if (balance - (committed.committed - required) < required) throw new AppError("Insufficient MarzPay funds to release this payout now", 409);
    const claimed = await tx.$executeRaw(Prisma.sql`UPDATE disbursement_batches SET status='planned', released_by=${actor}::uuid, released_at=CURRENT_TIMESTAMP, updated_at=CURRENT_TIMESTAMP WHERE id=${batch.id}::uuid AND status='awaiting_release'`);
    if (claimed !== 1) throw new AppError("This payout was released by someone else at the same time", 409);
    await tx.tibaPayCapitalReservation.update({ where: { intakeId }, data: { state: "consumed", consumedAt: new Date() } });
    await tx.tibaPayFacility.update({ where: { intakeId }, data: { state: "disbursing" } });
    await tx.auditEvent.create({ data: { actorId: actor, subjectUserId: facility.userId, action: "loan.disbursement_released", resourceType: "loan_application", resourceId: application.id, metadata: { channel: "tibapay", intakeId, batchId: batch.id, amount: terms.principal, walletAvailable: balance, note } } });
    await emitFacilityEvent(tx, intakeId, "payout.released");
    return { batchId: batch.id };
  });

  // A provider call never happens inside a database transaction.
  const first = await dispatchNextDisbursementLeg(released.batchId);
  if (!first.dispatched && first.outcome !== "unknown" && first.reason !== "no-dispatchable-leg") {
    await prisma.$transaction(async (tx) => { await emitFacilityEvent(tx, intakeId, "settlement.failed"); });
  }
  res.json({
    released: true,
    batchId: released.batchId,
    dispatch: { dispatched: first.dispatched, outcome: first.outcome ?? null, reference: first.reference ?? null },
    message: first.outcome === "unknown"
      ? "MarzPay did not confirm the request. Kuula is waiting for the provider's final status; do not resend this payout."
      : first.dispatched ? "Hospital payout sent to MarzPay. Settlement is confirmed by the provider callback." : "MarzPay did not accept the payout. Review it under payouts needing attention.",
  });
});

/**
 * Ends a facility that never paid the hospital. Before dispatch it is immediate; after a
 * provider failure, MarzPay must confirm every attempt failed. Capital is only then released.
 */
router.post("/:intakeId/cancel", async (req: Request, res: Response) => {
  const role = req.user!.role;
  if (!hasPermission(role, "loan.approve") && !hasPermission(role, "reconciliation.manage")) throw new AppError("Insufficient permissions", 403);
  const intakeId = uuidParam(req.params.intakeId, "facility");
  const actor = req.user!.userId;
  const reason = rationale(req.body?.reason);
  const facility = await prisma.tibaPayFacility.findUnique({ where: { intakeId }, include: { reservation: true } });
  if (!facility) throw new AppError("Healthcare facility not found", 404);
  if (!["offered", "accepted", "reserved", "disbursing"].includes(facility.state)) throw new AppError("Only a facility that has not paid the hospital can be cancelled", 409);

  if (facility.reservation?.batchId) {
    const batches = await prisma.$queryRaw<Array<{ status: string; total_settled: bigint }>>(Prisma.sql`SELECT status, total_settled FROM disbursement_batches WHERE id=${facility.reservation.batchId}::uuid`);
    const batch = batches[0];
    if (batch && batch.total_settled > BigInt(0)) throw new AppError("Part of this payout was confirmed sent; it cannot be cancelled", 409);
    if (batch && batch.status !== "cancelled") {
      // Verifies failed legs with MarzPay and refuses anything uncertain or in flight.
      await cancelUnpaidPayout({ applicationId: facility.applicationId, cancelledBy: actor, reason });
    }
  }

  await prisma.$transaction(async (tx) => {
    const current = await tx.tibaPayFacility.findUnique({ where: { intakeId }, include: { reservation: true } });
    if (!current || !["offered", "accepted", "reserved", "disbursing"].includes(current.state)) throw new AppError("The facility changed while it was being cancelled", 409);
    if (current.reservation?.batchId) {
      const batches = await tx.$queryRaw<Array<{ status: string; total_settled: bigint }>>(Prisma.sql`SELECT status, total_settled FROM disbursement_batches WHERE id=${current.reservation.batchId}::uuid FOR UPDATE`);
      if (batches[0] && (batches[0].status !== "cancelled" || batches[0].total_settled > BigInt(0))) throw new AppError("The payout is not confirmed cancelled", 409);
    }
    if (current.reservation?.batchId) await releaseOffsetsForBatch(tx, current.reservation.batchId);
    if (current.reservation && current.reservation.state !== "released") {
      await tx.tibaPayCapitalReservation.update({ where: { intakeId }, data: { state: "released", releasedBy: actor, releasedAt: new Date(), releaseReason: reason } });
    }
    await tx.tibaPayFacility.update({ where: { intakeId }, data: { state: "cancelled" } });
    await tx.loanApplication.updateMany({ where: { id: current.applicationId, status: { in: ["offered", "approved", "disbursing"] } }, data: { status: "cancelled", decisionNotes: "Healthcare facility cancelled: " + reason } });
    await tx.partnerFinancingRequest.update({ where: { id: current.partnerRequestId }, data: { status: "cancelled" } });
    await tx.tibaPayHealthcareIntake.update({ where: { id: intakeId }, data: { status: "withdrawn" } });
    await tx.auditEvent.create({ data: { actorId: actor, subjectUserId: current.userId, action: "tibapay.facility_cancelled", resourceType: "tibapay_intake", resourceId: intakeId, metadata: { reason, previousState: current.state, capitalReleased: Boolean(current.reservation) } } });
    await emitFacilityEvent(tx, intakeId, "facility.cancelled");
  });
  res.json({ cancelled: true });
});

export { OPEN_FACILITY_STATES };
export default router;
