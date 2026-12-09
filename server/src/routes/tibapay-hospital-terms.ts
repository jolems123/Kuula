import { Router, Request, Response, NextFunction } from "express";
import { Prisma } from "@prisma/client";
import prisma from "../lib/prisma.js";
import { authenticateToken, hasPermission, requirePermissions } from "../middleware/auth.js";
import { AppError } from "../middleware/error-handler.js";
import { opaqueReference } from "../lib/tibapay-intake.js";
import { partner, signed } from "../lib/tibapay-partner-middleware.js";
import { rationale, uuidParam } from "../lib/tibapay-facility.js";
import { buildHospitalTerms, hospitalTermsEnabled, parseRecourseClaim, parseTermsProposal, termsHash } from "../lib/tibapay-hospital-terms.js";
import { accrueRecourse, newId } from "../lib/tibapay-hospital-ops.js";

type Tx = Prisma.TransactionClient;
const DAY_MS = 86_400_000;

function gate(_req: Request, res: Response, next: NextFunction) {
  res.set("Cache-Control", "no-store");
  if (!hospitalTermsEnabled()) { res.status(404).json({ error: "Hospital partner terms unavailable" }); return; }
  next();
}

async function lockHospital(tx: Tx, hospitalRef: string) {
  await tx.$queryRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${"tibapay:hospital-terms:" + hospitalRef}, 0))::text`);
}

function publicTerms(row: { id: string; version: number; discountBps: number; recourseDays: number; terms: unknown; termsHash: string; state: string; proposedAt: Date; acceptedAt: Date | null; signerName: string | null } | null) {
  if (!row) return null;
  if (termsHash(row.terms) !== row.termsHash) throw new AppError("Hospital terms integrity failure", 409);
  return { id: row.id, version: row.version, discountBps: row.discountBps, recourseDays: row.recourseDays, terms: row.terms, termsHash: row.termsHash, state: row.state, proposedAt: row.proposedAt.toISOString(), acceptedAt: row.acceptedAt?.toISOString() ?? null, signerName: row.signerName };
}

function publicClaim(row: { id: string; reason: string; amount: bigint; recoveredAmount: bigint; state: string; evidenceRef: string; rationale: string; openedAt: Date; respondedAt: Date | null; responseNote: string | null; resolvedAt: Date | null; resolutionNote: string | null }, billRef: string | null) {
  return { id: row.id, billRef, reason: row.reason, amount: Number(row.amount), recoveredAmount: Number(row.recoveredAmount), state: row.state, evidenceRef: row.evidenceRef, rationale: row.rationale, openedAt: row.openedAt.toISOString(), respondedAt: row.respondedAt?.toISOString() ?? null, responseNote: row.responseNote, resolvedAt: row.resolvedAt?.toISOString() ?? null, resolutionNote: row.resolutionNote };
}

async function accrueClaim(tx: Tx, claim: { id: string; amount: bigint; intakeId: string }) {
  const facility = await tx.tibaPayFacility.findUniqueOrThrow({ where: { intakeId: claim.intakeId }, select: { userId: true, applicationId: true } });
  const application = await tx.loanApplication.findUniqueOrThrow({ where: { id: facility.applicationId }, select: { loanId: true } });
  return accrueRecourse(tx, claim, { userId: facility.userId, loanId: application.loanId });
}

// ---------------------------------------------------------------------------
// Hospital-facing, through the trusted TibaPay server (signed, single-use)
// ---------------------------------------------------------------------------
export const partnerRouter = Router();
partnerRouter.use(gate, partner, signed);

function signer(body: Record<string, unknown>) {
  const signerRef = opaqueReference(body.signerRef);
  const name = typeof body.signedByName === "string" ? body.signedByName.trim().replace(/\s+/g, " ") : "";
  if (name.length < 3 || name.length > 160 || body.explicitConsent !== true) throw new AppError("The hospital administrator must sign by name with explicit consent", 400);
  return { signerRef, name };
}

partnerRouter.post("/terms", async (req: Request, res: Response) => {
  const hospitalRef = opaqueReference(req.body?.hospitalRef);
  const [accepted, proposed] = await Promise.all([
    prisma.tibaPayHospitalTerms.findFirst({ where: { hospitalRef, state: "accepted" } }),
    prisma.tibaPayHospitalTerms.findFirst({ where: { hospitalRef, state: "proposed" } }),
  ]);
  res.json({ hospitalRef, accepted: publicTerms(accepted), proposed: publicTerms(proposed) });
});

partnerRouter.post("/terms/accept", async (req: Request, res: Response) => {
  const body = req.body || {};
  const hospitalRef = opaqueReference(body.hospitalRef);
  const termsId = uuidParam(body.termsId, "terms");
  const hash = body.termsHash;
  if (typeof hash !== "string" || !/^[a-f0-9]{64}$/.test(hash)) throw new AppError("Terms reference required", 400);
  const who = signer(body);
  const accepted = await prisma.$transaction(async (tx) => {
    await lockHospital(tx, hospitalRef);
    const row = await tx.tibaPayHospitalTerms.findUnique({ where: { id: termsId } });
    if (!row || row.hospitalRef !== hospitalRef) throw new AppError("Hospital terms not found", 404);
    if (row.state === "accepted" && row.termsHash === hash) return row;
    if (row.state !== "proposed") throw new AppError("These terms are no longer open for signature", 409);
    if (row.termsHash !== hash || termsHash(row.terms) !== hash) throw new AppError("The terms changed; review the current version", 409);
    await tx.tibaPayHospitalTerms.updateMany({ where: { hospitalRef, state: "accepted" }, data: { state: "superseded" } });
    const signedRow = await tx.tibaPayHospitalTerms.update({ where: { id: termsId }, data: { state: "accepted", acceptedAt: new Date(), signerRef: who.signerRef, signerName: who.name } });
    await tx.auditEvent.create({ data: { action: "tibapay.hospital_terms_accepted", resourceType: "tibapay_hospital_terms", resourceId: termsId, metadata: { hospitalRef, version: row.version, termsHash: hash, discountBps: row.discountBps, recourseDays: row.recourseDays, signerRef: who.signerRef } } });
    return signedRow;
  });
  res.json({ accepted: true, terms: publicTerms(accepted) });
});

partnerRouter.post("/recourse", async (req: Request, res: Response) => {
  const hospitalRef = opaqueReference(req.body?.hospitalRef);
  const claims = await prisma.tibaPayRecourseClaim.findMany({ where: { hospitalRef }, orderBy: { openedAt: "desc" }, take: 200 });
  const facilities = await prisma.tibaPayFacility.findMany({ where: { intakeId: { in: claims.map((c) => c.intakeId) } }, select: { intakeId: true, billRef: true } });
  const bills = new Map(facilities.map((f) => [f.intakeId, f.billRef]));
  res.json({ hospitalRef, claims: claims.map((c) => publicClaim(c, bills.get(c.intakeId) ?? null)) });
});

partnerRouter.post("/recourse/respond", async (req: Request, res: Response) => {
  const body = req.body || {};
  const hospitalRef = opaqueReference(body.hospitalRef);
  const claimId = uuidParam(body.claimId, "claim");
  const action = body.action;
  if (action !== "accept" && action !== "dispute") throw new AppError("Respond with accept or dispute", 400);
  const note = typeof body.note === "string" ? body.note.trim() : "";
  if (action === "dispute" && note.length < 20) throw new AppError("Explain the dispute (at least 20 characters)", 400);
  const who = signer(body);
  const result = await prisma.$transaction(async (tx) => {
    await lockHospital(tx, hospitalRef);
    const claim = await tx.tibaPayRecourseClaim.findUnique({ where: { id: claimId } });
    if (!claim || claim.hospitalRef !== hospitalRef) throw new AppError("Recourse claim not found", 404);
    if (claim.state !== "open") throw new AppError("This claim has already been answered", 409);
    const accrualTransactionId = action === "accept" ? await accrueClaim(tx, claim) : null;
    const updated = await tx.tibaPayRecourseClaim.update({ where: { id: claimId }, data: { state: action === "accept" ? "accepted" : "disputed", respondedAt: new Date(), responderRef: who.signerRef, responderName: who.name, responseNote: note || null, accrualTransactionId } });
    await tx.auditEvent.create({ data: { action: "tibapay.recourse_" + (action === "accept" ? "accepted" : "disputed"), resourceType: "tibapay_recourse_claim", resourceId: claimId, metadata: { hospitalRef, amount: Number(claim.amount), signerRef: who.signerRef } } });
    return updated;
  });
  const facility = await prisma.tibaPayFacility.findUnique({ where: { intakeId: result.intakeId }, select: { billRef: true } });
  res.json({ claim: publicClaim(result, facility?.billRef ?? null) });
});

// ---------------------------------------------------------------------------
// Kuula staff
// ---------------------------------------------------------------------------
export const adminRouter = Router();
adminRouter.use(authenticateToken, gate);

function canView(req: Request) {
  return ["report.view", "reconciliation.manage", "loan.approve", "admin.manage"].some((p) => hasPermission(req.user!.role, p as never));
}

adminRouter.get("/", async (req: Request, res: Response) => {
  if (!canView(req)) throw new AppError("Insufficient permissions", 403);
  const [terms, claims] = await Promise.all([
    prisma.tibaPayHospitalTerms.findMany({ orderBy: [{ hospitalRef: "asc" }, { version: "desc" }], take: 500 }),
    prisma.tibaPayRecourseClaim.findMany({ orderBy: { openedAt: "desc" }, take: 500 }),
  ]);
  const facilities = await prisma.tibaPayFacility.findMany({ where: { intakeId: { in: claims.map((c) => c.intakeId) } }, select: { intakeId: true, billRef: true } });
  const bills = new Map(facilities.map((f) => [f.intakeId, f.billRef]));
  res.json({ terms: terms.map((t) => ({ ...publicTerms(t), hospitalRef: t.hospitalRef, approvalRef: t.approvalRef, proposedBy: t.proposedBy })), claims: claims.map((c) => ({ ...publicClaim(c, bills.get(c.intakeId) ?? null), hospitalRef: c.hospitalRef, intakeId: c.intakeId, openedBy: c.openedBy, resolvedBy: c.resolvedBy })) });
});

adminRouter.post("/:hospitalRef/terms", requirePermissions("admin.manage"), async (req: Request, res: Response) => {
  const hospitalRef = opaqueReference(req.params.hospitalRef);
  const proposal = parseTermsProposal(req.body || {});
  const note = rationale(req.body?.rationale);
  const created = await prisma.$transaction(async (tx) => {
    await lockHospital(tx, hospitalRef);
    await tx.tibaPayHospitalTerms.updateMany({ where: { hospitalRef, state: "proposed" }, data: { state: "withdrawn" } });
    const last = await tx.tibaPayHospitalTerms.findFirst({ where: { hospitalRef }, orderBy: { version: "desc" }, select: { version: true } });
    const version = (last?.version ?? 0) + 1;
    const terms = buildHospitalTerms({ hospitalRef, version, ...proposal });
    const row = await tx.tibaPayHospitalTerms.create({ data: { id: newId(), hospitalRef, version, ...proposal, terms, termsHash: termsHash(terms), proposedBy: req.user!.userId } });
    await tx.auditEvent.create({ data: { actorId: req.user!.userId, action: "tibapay.hospital_terms_proposed", resourceType: "tibapay_hospital_terms", resourceId: row.id, metadata: { hospitalRef, version, ...proposal, rationale: note } } });
    return row;
  });
  res.status(201).json({ terms: publicTerms(created) });
});

adminRouter.post("/terms/:id/withdraw", requirePermissions("admin.manage"), async (req: Request, res: Response) => {
  const id = uuidParam(req.params.id, "terms");
  const note = rationale(req.body?.reason);
  const changed = await prisma.tibaPayHospitalTerms.updateMany({ where: { id, state: "proposed" }, data: { state: "withdrawn" } });
  if (changed.count !== 1) throw new AppError("Only unsigned terms can be withdrawn", 409);
  await prisma.auditEvent.create({ data: { actorId: req.user!.userId, action: "tibapay.hospital_terms_withdrawn", resourceType: "tibapay_hospital_terms", resourceId: id, metadata: { reason: note } } });
  res.json({ withdrawn: true });
});

adminRouter.post("/recourse", requirePermissions("reconciliation.manage"), async (req: Request, res: Response) => {
  const intakeId = uuidParam(req.body?.intakeId, "facility");
  const claim = parseRecourseClaim(req.body || {});
  const created = await prisma.$transaction(async (tx) => {
    const facility = await tx.tibaPayFacility.findUnique({ where: { intakeId } });
    if (!facility) throw new AppError("Healthcare facility not found", 404);
    await lockHospital(tx, facility.hospitalRef);
    if (!facility.hospitalTermsId) throw new AppError("This bill was financed without signed hospital terms, so recourse does not apply", 409);
    if (!["active", "closed"].includes(facility.state) || !facility.settledAt) throw new AppError("Recourse applies only after Kuula has paid the hospital", 409);
    const terms = await tx.tibaPayHospitalTerms.findUniqueOrThrow({ where: { id: facility.hospitalTermsId } });
    if (Date.now() > facility.settledAt.getTime() + terms.recourseDays * DAY_MS) throw new AppError(`The ${terms.recourseDays}-day recourse window for this bill has closed`, 409);
    const paid = await tx.$queryRaw<Array<{ settled: bigint }>>(Prisma.sql`SELECT total_settled AS settled FROM disbursement_batches WHERE application_id=${facility.applicationId}::uuid LIMIT 1`);
    const existing = await tx.tibaPayRecourseClaim.aggregate({ where: { intakeId, state: { notIn: ["withdrawn"] } }, _sum: { amount: true } });
    const received = Number(paid[0]?.settled ?? 0);
    if (claim.amount + Number(existing._sum.amount ?? 0) > received) throw new AppError(`Claims cannot exceed the UGX ${received.toLocaleString()} the hospital received for this bill`, 422);
    const row = await tx.tibaPayRecourseClaim.create({ data: { id: newId(), intakeId, hospitalRef: facility.hospitalRef, termsId: terms.id, reason: claim.reason, amount: BigInt(claim.amount), evidenceRef: claim.evidenceRef, rationale: claim.rationale, openedBy: req.user!.userId } });
    await tx.auditEvent.create({ data: { actorId: req.user!.userId, action: "tibapay.recourse_opened", resourceType: "tibapay_recourse_claim", resourceId: row.id, metadata: { intakeId, hospitalRef: facility.hospitalRef, reason: claim.reason, amount: claim.amount, evidenceRef: claim.evidenceRef } } });
    return row;
  });
  res.status(201).json({ claim: publicClaim(created, null) });
});

adminRouter.post("/recourse/:id/withdraw", requirePermissions("reconciliation.manage"), async (req: Request, res: Response) => {
  const id = uuidParam(req.params.id, "claim");
  const note = rationale(req.body?.reason);
  const changed = await prisma.tibaPayRecourseClaim.updateMany({ where: { id, state: { in: ["open", "disputed"] } }, data: { state: "withdrawn", resolvedAt: new Date(), resolutionNote: note } });
  if (changed.count !== 1) throw new AppError("Only an open or disputed claim can be withdrawn", 409);
  await prisma.auditEvent.create({ data: { actorId: req.user!.userId, action: "tibapay.recourse_withdrawn", resourceType: "tibapay_recourse_claim", resourceId: id, metadata: { reason: note } } });
  res.json({ withdrawn: true });
});

/** A disputed claim is decided by someone other than the officer who opened it. */
adminRouter.post("/recourse/:id/uphold", async (req: Request, res: Response) => {
  if (!hasPermission(req.user!.role, "loan.approve") && !hasPermission(req.user!.role, "admin.manage")) throw new AppError("Insufficient permissions", 403);
  const id = uuidParam(req.params.id, "claim");
  const note = rationale(req.body?.reason);
  const result = await prisma.$transaction(async (tx) => {
    const claim = await tx.tibaPayRecourseClaim.findUnique({ where: { id } });
    if (!claim) throw new AppError("Recourse claim not found", 404);
    await lockHospital(tx, claim.hospitalRef);
    const current = await tx.tibaPayRecourseClaim.findUniqueOrThrow({ where: { id } });
    if (current.state !== "disputed") throw new AppError("Only a disputed claim can be upheld", 409);
    if (current.openedBy === req.user!.userId) throw new AppError("Segregation of duties: the officer who opened a claim cannot decide its dispute", 403);
    const accrualTransactionId = await accrueClaim(tx, current);
    const updated = await tx.tibaPayRecourseClaim.update({ where: { id }, data: { state: "upheld", resolvedBy: req.user!.userId, resolvedAt: new Date(), resolutionNote: note, accrualTransactionId } });
    await tx.auditEvent.create({ data: { actorId: req.user!.userId, action: "tibapay.recourse_upheld", resourceType: "tibapay_recourse_claim", resourceId: id, metadata: { reason: note, amount: Number(current.amount) } } });
    return updated;
  });
  res.json({ claim: publicClaim(result, null) });
});
