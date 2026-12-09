import { Router, Request, Response, NextFunction } from "express";
import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import prisma from "../lib/prisma.js";
import { AppError } from "../middleware/error-handler.js";
import { partnerTokenMatches } from "../lib/tibapay-partner-auth.js";
import { verifySignature } from "../lib/tibapay-signing.js";
import { opaqueReference } from "../lib/tibapay-intake.js";
import { linkedBorrower } from "../lib/tibapay-borrower.js";
import { agreementHash, originationConfig, readAgreementTerms } from "../lib/tibapay-facility.js";
import { emitFacilityEvent, facilitySnapshot } from "../lib/tibapay-outbox.js";
import { issueOtpForUser, assertOtpForUser } from "../lib/otp-service.js";
import { initiateRepaymentCollection } from "../lib/repayment-collection.js";
import { createPaymentReference } from "../lib/marzpay.js";

/**
 * Binding healthcare facility endpoints for the trusted TibaPay server. TibaPay
 * authenticates the patient; Kuula independently re-verifies the linked borrower,
 * KYC and phone on every call and confirms acceptance with its own SMS code.
 */
const router = Router();

function gate(_req: Request, res: Response, next: NextFunction) {
  res.set("Cache-Control", "no-store");
  try { originationConfig(); } catch (error) {
    const status = error instanceof AppError ? error.statusCode : 503;
    res.status(status === 404 ? 404 : 503).json({ error: status === 404 ? "Healthcare financing unavailable" : "Healthcare financing is not activated" });
    return;
  }
  next();
}

function partner(req: Request, res: Response, next: NextFunction) {
  const secret = process.env.TIBAPAY_INTAKE_TOKEN;
  if (!secret || secret === process.env.TIBAPAY_PARTNER_TOKEN || !partnerTokenMatches(req.get("authorization"), secret)) {
    res.status(401).json({ error: "Invalid partner credentials" });
    return;
  }
  next();
}

/** Signed, single-use requests: a captured call cannot be replayed or altered. */
async function signed(req: Request, res: Response, next: NextFunction) {
  const secret = process.env.TIBAPAY_REQUEST_SIGNING_SECRET;
  if (secret && (secret === process.env.TIBAPAY_INTAKE_TOKEN || secret === process.env.TIBAPAY_PARTNER_TOKEN || secret === process.env.TIBAPAY_EVENTS_SIGNING_SECRET)) {
    res.status(503).json({ error: "Healthcare financing is not activated" });
    return;
  }
  const check = verifySignature(secret, {
    timestamp: req.get("x-tibapay-timestamp"),
    nonce: req.get("x-tibapay-nonce"),
    signature: req.get("x-tibapay-signature"),
    method: req.method,
    path: req.originalUrl.split("?")[0],
    body: (req as Request & { rawBody?: Buffer }).rawBody,
  });
  if (!check.ok) {
    res.status(check.reason === "not_configured" ? 503 : 401).json({ error: check.reason === "not_configured" ? "Healthcare financing is not activated" : "Invalid request signature" });
    return;
  }
  try {
    await prisma.tibaPayRequestNonce.create({ data: { nonce: check.nonce } });
  } catch (error) {
    if ((error as { code?: string }).code === "P2002") { res.status(409).json({ error: "Replayed request rejected" }); return; }
    throw error;
  }
  next();
}

router.use(gate, partner, signed);

type Tx = Prisma.TransactionClient;

async function borrowerFacility(tx: Tx, body: Record<string, unknown>) {
  const partnerRef = opaqueReference(body.partnerRef);
  const billRef = opaqueReference(body.billRef);
  const user = await linkedBorrower(tx, partnerRef, body.phone);
  const facility = await tx.tibaPayFacility.findUnique({ where: { billRef } });
  if (!facility || facility.userId !== user.id) throw new AppError("Healthcare facility not found", 404);
  return { user, facility };
}

function publicAgreement(facility: { terms: unknown; agreementHash: string; agreementVersion: string }) {
  const terms = readAgreementTerms(facility.terms);
  if (agreementHash(terms) !== facility.agreementHash) throw new AppError("Agreement integrity failure", 409);
  return { terms, agreementHash: facility.agreementHash, agreementVersion: facility.agreementVersion };
}

router.post("/agreement", async (req: Request, res: Response) => {
  const result = await prisma.$transaction(async (tx) => {
    const { facility } = await borrowerFacility(tx, req.body || {});
    return { agreement: publicAgreement(facility), snapshot: await facilitySnapshot(tx, facility.intakeId) };
  });
  res.json(result);
});

router.post("/acceptance-code", async (req: Request, res: Response) => {
  const hash = req.body?.agreementHash;
  if (typeof hash !== "string" || !/^[a-f0-9]{64}$/.test(hash)) throw new AppError("Agreement reference required", 400);
  const user = await prisma.$transaction(async (tx) => {
    const { user, facility } = await borrowerFacility(tx, req.body || {});
    if (facility.state !== "offered") throw new AppError("This agreement is no longer open for acceptance", 409);
    if (facility.offerExpiresAt <= new Date()) throw new AppError("This agreement offer has expired", 409);
    if (hash !== facility.agreementHash) throw new AppError("The agreement changed; review the current terms", 409);
    await tx.tibaPayFacility.update({ where: { intakeId: facility.intakeId }, data: { challengeHash: hash, challengeSentAt: new Date() } });
    return user;
  });
  const full = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
  await issueOtpForUser(full, "loan_acceptance");
  res.json({ sent: true, expiresInSeconds: 600, destination: "****" + String(full.phone || "").slice(-3) });
});

function normalizedName(value: unknown): string {
  return typeof value === "string" ? value.trim().replace(/\s+/g, " ").toLocaleLowerCase("en") : "";
}

router.post("/accept", async (req: Request, res: Response) => {
  const body = req.body || {};
  const hash = body.agreementHash;
  if (typeof hash !== "string" || !/^[a-f0-9]{64}$/.test(hash) || body.explicitConsent !== true) throw new AppError("Explicit acceptance of the exact agreement is required", 400);

  // Pre-checks and the code check run outside the transaction so a wrong code is counted.
  const pre = await prisma.$transaction(async (tx) => borrowerFacility(tx, body));
  if (pre.facility.state !== "offered") {
    if (pre.facility.agreementHash === hash && pre.facility.acceptedAt) {
      res.json({ accepted: true, duplicate: true, snapshot: await facilitySnapshot(prisma as unknown as Tx, pre.facility.intakeId) });
      return;
    }
    throw new AppError("This agreement is no longer open for acceptance", 409);
  }
  if (!normalizedName(body.signedByName) || normalizedName(body.signedByName) !== normalizedName(pre.user.fullName)) {
    throw new AppError("Type your full registered name exactly to sign", 422);
  }
  const fullUser = await prisma.user.findUniqueOrThrow({ where: { id: pre.user.id } });
  await assertOtpForUser(fullUser, "loan_acceptance", body.code);

  const outcome = await prisma.$transaction(async (tx) => {
    const { user, facility } = await borrowerFacility(tx, body);
    if (facility.state !== "offered") throw new AppError("This agreement is no longer open for acceptance", 409);
    const now = new Date();
    if (facility.offerExpiresAt <= now) throw new AppError("This agreement offer has expired", 409);
    if (hash !== facility.agreementHash || facility.challengeHash !== hash || !facility.challengeSentAt || now.getTime() - facility.challengeSentAt.getTime() > 10 * 60_000) {
      throw new AppError("Request a new code for the current agreement", 409);
    }
    const { terms } = publicAgreement(facility);
    // The code is single-use: it is cleared only if it is still the one just verified.
    const cleared = await tx.user.updateMany({
      where: { id: user.id, otpHash: fullUser.otpHash, otpPurpose: "loan_acceptance" },
      data: { otpHash: null, otpPurpose: null, otpExpiresAt: null, otpAttempts: 0, otpLockedUntil: null },
    });
    if (cleared.count !== 1) throw new AppError("This code was already used", 409);
    const application = await tx.loanApplication.findUnique({ where: { id: facility.applicationId } });
    if (!application || application.status !== "offered" || application.acceptedAt) throw new AppError("The loan offer is no longer open", 409);
    const clientContext = {
      channel: "tibapay",
      signatureVersion: "typed_name_sms_otp_v1",
      signedByName: String(body.signedByName).trim().slice(0, 160),
      explicitConsent: true,
      otpVerifiedAt: now.toISOString(),
      clientIpHash: typeof body.clientIp === "string" ? createHash("sha256").update(body.clientIp).digest("hex") : null,
      userAgent: typeof body.userAgent === "string" ? body.userAgent.slice(0, 200) : null,
    };
    await tx.loanAgreementAcceptance.create({
      data: { applicationId: application.id, userId: user.id, agreementVersion: facility.agreementVersion, agreementHash: facility.agreementHash, termsSnapshot: terms as unknown as Prisma.InputJsonValue, clientContext },
    });
    const claimed = await tx.loanApplication.updateMany({
      where: { id: application.id, status: "offered", acceptedAt: null },
      data: { status: "approved", acceptedAt: now, loanId: application.loanId || application.id },
    });
    if (claimed.count !== 1) throw new AppError("The loan offer is no longer open", 409);
    await tx.tibaPayFacility.update({ where: { intakeId: facility.intakeId }, data: { state: "accepted", acceptedAt: now, challengeHash: null } });
    await tx.partnerFinancingRequest.update({ where: { id: facility.partnerRequestId }, data: { status: "accepted" } });
    await tx.auditEvent.create({ data: { actorId: user.id, subjectUserId: user.id, action: "loan.agreement_accepted", resourceType: "loan_application", resourceId: application.id, metadata: { channel: "tibapay", agreementVersion: facility.agreementVersion, agreementHash: facility.agreementHash, intakeId: facility.intakeId } } });
    await tx.notification.create({ data: { userId: user.id, title: "Healthcare loan agreement signed", body: `You signed agreement ${application.agreementNumber}. Kuula pays the hospital directly after independent finance approval. You owe nothing until the hospital payment is confirmed.`, type: "success" } });
    await emitFacilityEvent(tx, facility.intakeId, "agreement.accepted");
    return facility.intakeId;
  });
  res.json({ accepted: true, duplicate: false, snapshot: await facilitySnapshot(prisma as unknown as Tx, outcome) });
});

router.post("/status", async (req: Request, res: Response) => {
  const snapshot = await prisma.$transaction(async (tx) => {
    const { facility } = await borrowerFacility(tx, req.body || {});
    return facilitySnapshot(tx, facility.intakeId);
  });
  res.json({ snapshot });
});

router.post("/repayments", async (req: Request, res: Response) => {
  const body = req.body || {};
  const key = body.idempotencyKey;
  if (typeof key !== "string" || !/^[A-Za-z0-9_-]{16,80}$/.test(key)) throw new AppError("Idempotency key required", 400);
  const amount = body.amount;
  if (typeof amount !== "number" || !Number.isSafeInteger(amount) || amount <= 0) throw new AppError("A whole-shilling repayment amount is required", 400);

  const prepare = () => prisma.$transaction(async (tx) => {
    const { user, facility } = await borrowerFacility(tx, body);
    const existing = await tx.tibaPayRepaymentRequest.findUnique({ where: { idempotencyKey: key } });
    if (existing) {
      if (existing.intakeId !== facility.intakeId || Number(existing.amount) !== amount) throw new AppError("Idempotency key was used for a different repayment", 409);
      return { replay: true as const, reference: existing.reference, user, facility };
    }
    if (facility.state !== "active") throw new AppError("This healthcare loan is not open for repayment", 409);
    const application = await tx.loanApplication.findUnique({ where: { id: facility.applicationId }, select: { loanId: true } });
    if (!application?.loanId) throw new AppError("Healthcare loan account is unavailable", 409);
    const reference = createPaymentReference();
    await tx.tibaPayRepaymentRequest.create({ data: { idempotencyKey: key, intakeId: facility.intakeId, amount: BigInt(amount), reference } });
    return { replay: false as const, reference, loanId: application.loanId, user, facility };
  });
  // Two simultaneous retries with one key: the loser re-reads and answers as a replay.
  let prepared: Awaited<ReturnType<typeof prepare>>;
  try { prepared = await prepare(); }
  catch (error) {
    if ((error as { code?: string }).code !== "P2002") throw error;
    prepared = await prepare();
  }

  if (prepared.replay) {
    const transaction = await prisma.transaction.findUnique({ where: { reference: prepared.reference }, select: { status: true, providerStatus: true } });
    res.status(transaction ? 200 : 202).json({ reference: prepared.reference, duplicate: true, status: transaction?.status ?? "not_started", snapshot: await facilitySnapshot(prisma as unknown as Tx, prepared.facility.intakeId) });
    return;
  }
  const result = await initiateRepaymentCollection({ userId: prepared.user.id, loanId: prepared.loanId, amount, reference: prepared.reference });
  await prisma.$transaction(async (tx) => { await emitFacilityEvent(tx, prepared.facility.intakeId, "repayment.initiated"); });
  res.status(result.status).json({
    reference: prepared.reference,
    duplicate: false,
    status: result.status === 202 ? "confirming" : "pending_customer_approval",
    message: result.body.message ?? null,
    snapshot: await facilitySnapshot(prisma as unknown as Tx, prepared.facility.intakeId),
  });
});

router.post("/repayment-status", async (req: Request, res: Response) => {
  const reference = req.body?.reference;
  if (typeof reference !== "string" || reference.length > 100) throw new AppError("Payment reference required", 400);
  const result = await prisma.$transaction(async (tx) => {
    const { facility } = await borrowerFacility(tx, req.body || {});
    const request = await tx.tibaPayRepaymentRequest.findUnique({ where: { reference } });
    if (!request || request.intakeId !== facility.intakeId) throw new AppError("Repayment not found", 404);
    const transaction = await tx.transaction.findUnique({ where: { reference }, select: { status: true, amount: true, reconciliationStatus: true } });
    return { reference, status: transaction?.status ?? "not_started", amount: Number(request.amount), reconciliation: transaction?.reconciliationStatus ?? null, snapshot: await facilitySnapshot(tx, facility.intakeId) };
  });
  res.json(result);
});

/**
 * Hospital-scoped settlement receipt. Returns only the payment facts the hospital
 * needs: no borrower identity, terms or repayment information.
 */
router.post("/hospital-settlement", async (req: Request, res: Response) => {
  const hospitalRef = opaqueReference(req.body?.hospitalRef);
  const billRef = opaqueReference(req.body?.billRef);
  const facility = await prisma.tibaPayFacility.findUnique({ where: { billRef } });
  if (!facility || facility.hospitalRef !== hospitalRef) { res.json({ found: false }); return; }
  const snapshot = await facilitySnapshot(prisma as unknown as Tx, facility.intakeId);
  if (!snapshot) { res.json({ found: false }); return; }
  res.json({
    found: true,
    hospitalRef,
    billRef,
    amount: snapshot.principal,
    lender: snapshot.lender,
    facilityState: ["offered", "accepted", "reserved"].includes(snapshot.state) ? "approved_awaiting_payment" : snapshot.state === "disbursing" ? "payment_in_progress" : ["active", "closed"].includes(snapshot.state) ? "paid" : "not_proceeding",
    settlement: snapshot.settlement,
  });
});

export default router;
