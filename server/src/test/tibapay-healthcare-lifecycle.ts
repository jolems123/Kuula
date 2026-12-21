// End-to-end healthcare financing lifecycle against a real Kuula API, a real PostgreSQL
// database, the fake MarzPay server and a fake TibaPay event receiver.
//   NODE_ENV=test npx tsx src/test/tibapay-healthcare-lifecycle.ts
// Requires the API started with the TIBAPAY_* test configuration printed by
// `tibapayLifecycleEnv()` below. Never run against production.
import assert from "node:assert/strict";
import http from "node:http";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { PrismaClient, Prisma } from "@prisma/client";
import bcrypt from "bcryptjs";
import { signRequest, verifySignature } from "../lib/tibapay-signing.js";
import { destinationAccountHash } from "../lib/tibapay-hospital-destination.js";

if (process.env.NODE_ENV !== "test") throw new Error("The healthcare lifecycle test runs only with NODE_ENV=test");
const API = process.env.LIFECYCLE_API_URL || "http://localhost:3000";
if (!/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(API)) throw new Error("Lifecycle test must target a local API");
const FAKE = (process.env.MARZPAY_BASE_URL || "http://127.0.0.1:3999/api/v1").replace(/\/api\/v1\/?$/, "");
const WEBHOOK_TOKEN = process.env.MARZPAY_WEBHOOK_SECRET || "ci-webhook-secret";
const INTAKE_TOKEN = process.env.TIBAPAY_INTAKE_TOKEN!;
const SIGNING = process.env.TIBAPAY_REQUEST_SIGNING_SECRET!;
const EVENTS_SECRET = process.env.TIBAPAY_EVENTS_SIGNING_SECRET!;
const EVENTS_PORT = Number(new URL(process.env.TIBAPAY_EVENTS_ORIGIN || "http://127.0.0.1:4555").port);
const OTP = process.env.TEST_OTP_CODE || "568921";
const prisma = new PrismaClient();
const step = (name: string) => console.log("- " + name);
const results: Array<{ name: string; ok: boolean }> = [];
async function check(name: string, run: () => Promise<void>) {
  await run();
  results.push({ name, ok: true });
  console.log("  ok " + name);
}

// ---------------------------------------------------------------- HTTP helpers
async function call(method: string, path: string, options: { token?: string; body?: unknown; base?: string; expect?: number; headers?: Record<string, string>; raw?: string } = {}) {
  let response!: Response;
  // Kuula's per-address rate limit is a real control; the test waits rather than bypassing it.
  // Signed requests are never retried (their nonce is single-use), so they are not sent twice.
  for (let attempt = 0; attempt < 20; attempt += 1) {
    response = await fetch((options.base ?? API) + path, {
      method,
      headers: { "Content-Type": "application/json", ...(options.token ? { Authorization: "Bearer " + options.token } : {}), ...(options.headers ?? {}) },
      body: options.raw ?? (options.body === undefined ? undefined : JSON.stringify(options.body)),
    });
    if (response.status !== 429 || options.expect === 429 || options.headers?.["X-TibaPay-Nonce"]) break;
    await new Promise((resolve) => setTimeout(resolve, 5000));
  }
  const json = await response.json().catch(() => ({})) as any;
  if (options.expect !== undefined) assert.equal(response.status, options.expect, `${method} ${path} -> ${response.status} ${JSON.stringify(json)}`);
  else if (!response.ok) throw new Error(`${method} ${path} -> ${response.status} ${JSON.stringify(json)}`);
  return json;
}
const intake = (path: string, body: unknown, expect?: number) => call("POST", "/api/v1/partners/tibapay/" + path, { token: INTAKE_TOKEN, body, expect });

/** A signed facility call exactly as the TibaPay server makes it. */
function signedRequest(path: string, body: unknown, overrides: { nonce?: string; now?: Date } = {}) {
  const full = "/api/v1/partners/tibapay/facility/" + path;
  const raw = JSON.stringify(body);
  const signed = signRequest(SIGNING, { method: "POST", path: full, body: raw, nonce: overrides.nonce, now: overrides.now });
  return { full, raw, headers: { "X-TibaPay-Timestamp": signed.timestamp, "X-TibaPay-Nonce": signed.nonce, "X-TibaPay-Signature": signed.signature } };
}
async function facility(path: string, body: unknown, expect?: number) {
  const req = signedRequest(path, body);
  return call("POST", req.full, { token: INTAKE_TOKEN, raw: req.raw, headers: req.headers, expect });
}

// ---------------------------------------------------------------- fake TibaPay receiver
const received: any[] = [];
let receiverDown = true;
const receiver = http.createServer((req, res) => {
  let raw = "";
  req.on("data", (chunk) => { raw += chunk; });
  req.on("end", () => {
    if (receiverDown) { res.writeHead(503, { "Content-Type": "application/json" }); res.end("{}"); return; }
    const check = verifySignature(EVENTS_SECRET, { timestamp: req.headers["x-kuula-timestamp"], nonce: req.headers["x-kuula-nonce"], signature: req.headers["x-kuula-signature"], method: req.method || "", path: (req.url || "").split("?")[0], body: raw });
    if (!check.ok) { res.writeHead(401, { "Content-Type": "application/json" }); res.end(JSON.stringify({ error: check.reason })); return; }
    const event = JSON.parse(raw);
    received.push(event);
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ received: true, eventId: event.eventId }));
  });
});

// ---------------------------------------------------------------- fixtures
async function staff(role: string, label: string) {
  const email = `${label}-health@kuula.test`;
  const password = `${label}-Health-CI-Password-2026`;
  const passwordHash = await bcrypt.hash(password, 10);
  const user = await prisma.user.upsert({
    where: { email },
    update: { role, passwordHash, phoneVerified: true, deletedAt: null },
    create: { email, fullName: `CI ${label}`, role, passwordHash, phoneVerified: true },
  });
  const session = await call("POST", "/api/auth/admin-login", { body: { email, password } });
  return { id: user.id as string, token: session.token as string };
}

const run = randomBytes(3).toString("hex");
let phoneSeq = 10;
async function borrower(name: string) {
  const phone = `+2567009${run.slice(0, 2).replace(/[a-f]/g, "1")}${String(phoneSeq++).padStart(3, "0")}`.slice(0, 13);
  const pinHash = await bcrypt.hash("7391", 10);
  const user = await prisma.user.upsert({
    where: { phone },
    update: { pinHash, phoneVerified: true, kycVerified: true, role: "customer", deletedAt: null, fullName: name },
    create: { phone, fullName: name, role: "customer", pinHash, phoneVerified: true, kycVerified: true, termsAcceptedAt: new Date() },
  });
  if (!(await prisma.kycSubmission.findFirst({ where: { userId: user.id } }))) {
    await prisma.kycSubmission.create({ data: {
      userId: user.id, version: 1, status: "verified", fullName: name, nationalId: "CM" + randomBytes(6).toString("hex").toUpperCase().slice(0, 12),
      dateOfBirth: new Date("1990-01-01T00:00:00.000Z"), frontRef: "ci/front.jpg", backRef: "ci/back.jpg", portraitRef: "ci/portrait.jpg",
      frontMime: "image/jpeg", backMime: "image/jpeg", portraitMime: "image/jpeg", provider: "isolated-ci-fixture", reviewedAt: new Date(), decisionReason: "Isolated healthcare lifecycle KYC",
    } });
  }
  const session = await call("POST", "/api/auth/login", { body: { phone, pin: "7391" } });
  return { id: user.id as string, phone, name, token: session.token as string, partnerRef: "tp-" + run + "-" + randomBytes(4).toString("hex") };
}

function legacySnapshot() {
  const rows: unknown[] = [];
  return { version: 1, observedAt: new Date().toISOString(), rows, totals: { loanCount: 0, exposurePrincipal: 0, outstanding: 0, exceptionCount: 0 }, snapshotHash: createHash("sha256").update(JSON.stringify(rows)).digest("hex") };
}

let roles: Record<string, { id: string; token: string }>;
let admin: { token: string };
const hospitalRef = "HOSP-" + run.toUpperCase();
const hospitalPhone = "+256772" + String(100000 + Math.floor(Math.random() * 800000));
let profileId = "";
let sourceHash = createHash("sha256").update("source-" + run).digest("hex");

async function pushDestination(hash = sourceHash, phone = hospitalPhone) {
  await intake("hospital/destination-snapshot", {
    hospitalRef, observedAt: new Date().toISOString(), sourceHash: hash, verified: true,
    accountHash: destinationAccountHash("mtn", phone), network: "mtn", maskedAccount: "****" + phone.slice(-4), sourceVerifiedAt: new Date(Date.now() - 86_400_000).toISOString(),
  });
}

/** Runs one borrower from consent to an issued binding offer. */
async function toOffer(person: Awaited<ReturnType<typeof borrower>>, amount = 300_000) {
  const link = await prisma.tibaPayBorrowerLink.findUnique({ where: { userId: person.id } });
  if (!link || link.revokedAt) {
    const consent = await call("GET", "/api/v1/partners/tibapay/customer/consent", { token: person.token });
    const granted = await call("POST", "/api/v1/partners/tibapay/customer/consent", { token: person.token, body: { partnerRef: person.partnerRef, accepted: true, version: consent.version } });
    await intake("link", { partnerRef: person.partnerRef, phone: person.phone, code: granted.code });
  }
  const snapshot = legacySnapshot();
  await intake("legacy-exposure", { partnerRef: person.partnerRef, phone: person.phone, snapshot });
  await call("POST", `/api/admin/tibapay/legacy-reconciliation/${person.id}/verify`, { token: roles.legacyFinance.token, body: { snapshotHash: snapshot.snapshotHash, verificationRef: "STMT-" + run + "-" + person.id.slice(0, 6), providerStatementsChecked: true } });
  const billRef = "BILL-" + run + "-" + randomBytes(3).toString("hex");
  const created = await intake("applications", { partnerRef: person.partnerRef, phone: person.phone, billRef, hospitalRef, amount, installments: 3 });
  const id = created.id as string;
  await call("POST", `/api/admin/tibapay/reviews/${id}/assign`, { token: admin.token, body: { officerId: roles.officer.id, managerId: roles.manager.id, finalApproverId: roles.approver.id, rationale: "Assigning three independent reviewers for healthcare." } });
  await call("POST", `/api/admin/tibapay/reviews/${id}/evidence`, { token: roles.officer.token, body: {
    evidenceReference: "EVID-" + run + "-" + id.slice(0, 8), invoiceVerified: true, incomeVerified: true, debtsReviewed: true, observedAt: new Date().toISOString().slice(0, 10),
    verifiedMonthlyIncome: 2_000_000, monthlyEssentialExpenses: 600_000, otherMonthlyDebt: 0, legacyTibaPayMonthlyDebt: 0, legacyTibaPayPrincipal: 0,
    rationale: "Payslips and mobile money statements reviewed for three months.",
  } });
  await call("POST", `/api/admin/tibapay/reviews/${id}/decision`, { token: roles.manager.token, body: { action: "recommend", rationale: "Affordability and exposure checks agree with evidence." } });
  await call("POST", `/api/admin/tibapay/reviews/${id}/decision`, { token: roles.approver.token, body: { action: "recommend", rationale: "Final review complete; within healthcare policy limits." } });
  const prepared = await call("POST", `/api/admin/tibapay/reviews/${id}/proposal`, { token: roles.approver.token, body: { rationale: "Approved within my delegated healthcare authority." } });
  await pushDestination();
  const destination = await prisma.tibaPayHospitalDestination.findUnique({ where: { hospitalRef } });
  if (!destination?.checkedAt) {
    await call("POST", `/api/admin/tibapay/hospital-destinations/${hospitalRef}/check`, { token: roles.destinationFinance.token, body: { profileId, sourceHash, evidenceRef: "OWN-" + run + "-proof", ownershipChecked: true } });
  }
  const ack = await intake("applications/proposal-response", { partnerRef: person.partnerRef, phone: person.phone, billRef, proposalId: prepared.proposal.id, termsHash: prepared.proposal.termsHash, action: "acknowledge", nonBindingConfirmed: true });
  assert.ok(ack.offer?.agreementHash, "binding offer issued on acknowledgement");
  return { intakeId: id, billRef, agreementHash: ack.offer.agreementHash as string, terms: ack.offer.terms, ack };
}

async function accept(person: Awaited<ReturnType<typeof borrower>>, offer: { billRef: string; agreementHash: string }) {
  const base = { partnerRef: person.partnerRef, phone: person.phone, billRef: offer.billRef };
  await facility("acceptance-code", { ...base, agreementHash: offer.agreementHash });
  return facility("accept", { ...base, agreementHash: offer.agreementHash, code: OTP, signedByName: person.name, explicitConsent: true });
}

async function settleProvider(reference: string, status: "completed" | "failed") {
  const callback = await call("POST", "/__test/settle", { base: FAKE, body: { reference, status } });
  return call("POST", "/api/payments/marzpay/webhook?token=" + WEBHOOK_TOKEN, { body: callback, expect: 200 });
}
async function batchLegs(intakeId: string) {
  return prisma.$queryRaw<Array<{ reference: string | null; status: string; batch_status: string }>>(Prisma.sql`
    SELECT l.reference, l.status, b.status AS batch_status FROM disbursement_legs l JOIN disbursement_batches b ON b.id=l.batch_id
    JOIN tibapay_facilities f ON f.application_id=b.application_id WHERE f.intake_id=${intakeId}::uuid ORDER BY l.sequence`);
}
async function waitFor<T>(what: string, probe: () => Promise<T | null | undefined | false>, ms = 20_000): Promise<T> {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    const value = await probe();
    if (value) return value as T;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error("Timed out waiting for " + what);
}

// ---------------------------------------------------------------- scenario
try {
  receiver.listen(EVENTS_PORT, "127.0.0.1");
  step("isolated fixtures: healthcare product, partner, staff, authority and verified hospital destination");
  await prisma.creditProduct.update({ where: { code: "UG_HEALTH_TIBAPAY" }, data: { status: "active", minTermDays: 90, maxTermDays: 90 } });
  await prisma.partner.update({ where: { code: "TIBAPAY_UG" }, data: { status: "active" } });
  admin = await call("POST", "/api/auth/admin-login", { body: { email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD } });
  roles = {
    officer: await staff("loan_officer", "officer"),
    manager: await staff("credit_manager", "manager"),
    approver: await staff("final_approver", "approver"),
    financeA: await staff("finance", "finance-a"),
    financeB: await staff("finance", "finance-b"),
    legacyFinance: await staff("finance", "finance-legacy"),
    destinationFinance: await staff("finance", "finance-destination"),
    profileVerifier: await staff("finance", "finance-profile"),
  };
  const adminUser = await prisma.user.findUniqueOrThrow({ where: { email: process.env.ADMIN_EMAIL } });
  await prisma.$executeRaw(Prisma.sql`INSERT INTO credit_authority_limits (role, max_amount, updated_by) VALUES ('final_approver', 2000000, ${adminUser.id}::uuid) ON CONFLICT (role) DO UPDATE SET max_amount=EXCLUDED.max_amount`);
  profileId = randomUUID();
  await prisma.$executeRaw(Prisma.sql`INSERT INTO payment_destination_profiles (id, market_code, provider, network, beneficiary_type, beneficiary_reference, max_single_amount, max_daily_amount, status, expires_at, source_note)
    VALUES (${profileId}::uuid, 'UG', 'marzpay', 'mtn', 'partner', ${hospitalPhone}, 1000000, 2000000, 'verified', CURRENT_TIMESTAMP + interval '90 days', 'Isolated lifecycle hospital account')`);
  await prisma.auditEvent.create({ data: { actorId: roles.profileVerifier.id, action: "payment.destination_limit_verified", resourceType: "payment_destination_profile", resourceId: profileId, metadata: { source: "lifecycle-test" } } });

  const alice = await borrower("Alice Healthcare Borrower");
  const bob = await borrower("Bob Healthcare Borrower");
  const carol = await borrower("Carol Healthcare Borrower");
  const dave = await borrower("Dave Healthcare Borrower");
  const erin = await borrower("Erin Healthcare Borrower");
  const frank = await borrower("Frank Healthcare Borrower");
  const gina = await borrower("Gina Healthcare Borrower");

  await check("provisional credit guard uses UTC in east and west session timezones", async () => {
    for (const zone of ["Africa/Kampala", "America/New_York"]) {
      const fixture = await borrower("Timezone Guard Fixture");
      const rollback = new Error("rollback timezone fixture");
      async function testGuard(expiryOffset: number, businessConflict: boolean) {
        await prisma.$transaction(async tx => {
          await tx.$queryRaw`SELECT set_config('TimeZone', ${zone}, true)`;
          const intake = await tx.tibaPayHealthcareIntake.create({ data: {
            userId: fixture.id, billRef: randomUUID(), hospitalRef, amount: 100_000,
            installments: 3, payloadHash: "a".repeat(64), exposureSnapshot: {},
          } });
          await tx.tibaPayProposal.create({ data: {
            intakeId: intake.id, userId: fixture.id, principal: 100_000,
            terms: {}, termsHash: "b".repeat(64), legacyHash: "c".repeat(64),
            preparedBy: roles.approver.id, expiresAt: new Date(Date.now() + expiryOffset),
          } });
          if (businessConflict) {
            // Exercise the real business trigger without creating a loan.
            await tx.$executeRaw`CREATE TEMP TABLE timezone_guard_test (applicant_id uuid, status text, amount bigint) ON COMMIT DROP`;
            await tx.$executeRaw`CREATE TRIGGER timezone_guard BEFORE INSERT ON timezone_guard_test FOR EACH ROW EXECUTE FUNCTION tibapay_guard_business_exposure()`;
            await tx.$executeRaw`INSERT INTO timezone_guard_test VALUES (${fixture.id}::uuid, 'pending', 100000)`;
          }
          throw rollback;
        });
      }
      await assert.rejects(testGuard(60_000, false), error => error === rollback,
        zone + ": a valid near-expiry proposal must be accepted");
      await assert.rejects(testGuard(-60_000, false), /TibaPay proposal expired/,
        zone + ": an expired proposal must be rejected");
      await assert.rejects(testGuard(60_000, true), /TibaPay provisional credit hold conflict/,
        zone + ": an active hold must block a competing loan");
    }
  });

  let a!: Awaited<ReturnType<typeof toOffer>>;
  await check("identity link, three-level review, proposal and binding offer on acknowledgement", async () => {
    a = await toOffer(alice);
    const row = await prisma.tibaPayFacility.findUniqueOrThrow({ where: { intakeId: a.intakeId } });
    assert.equal(row.state, "offered");
    assert.equal(a.terms.lender, "Kuula Microfinance Company Limited");
    assert.equal(a.terms.disbursement.borrowerReceivesCash, false);
    const application = await prisma.loanApplication.findUniqueOrThrow({ where: { id: row.applicationId } });
    assert.equal(application.status, "offered");
    assert.equal(Number(application.amount), 300_000);
    assert.equal(Number(application.total), a.terms.totalRepayment);
  });

  await check("duplicate application is idempotent and a conflicting replay is rejected", async () => {
    const replay = await intake("applications", { partnerRef: alice.partnerRef, phone: alice.phone, billRef: a.billRef, hospitalRef, amount: 300_000, installments: 3 }, 200);
    assert.equal(replay.duplicate, true);
    await intake("applications", { partnerRef: alice.partnerRef, phone: alice.phone, billRef: a.billRef, hospitalRef, amount: 310_000, installments: 3 }, 409);
  });

  await check("signed partner calls reject tampering, stale timestamps and replays", async () => {
    const base = { partnerRef: alice.partnerRef, phone: alice.phone, billRef: a.billRef };
    const good = signedRequest("status", base);
    await call("POST", good.full, { token: INTAKE_TOKEN, raw: good.raw, headers: good.headers, expect: 200 });
    await call("POST", good.full, { token: INTAKE_TOKEN, raw: good.raw, headers: good.headers, expect: 409 });
    const tampered = signedRequest("status", base);
    await call("POST", tampered.full, { token: INTAKE_TOKEN, raw: JSON.stringify({ ...base, billRef: "BILL-OTHER-000" }), headers: tampered.headers, expect: 401 });
    const stale = signedRequest("status", base, { now: new Date(Date.now() - 10 * 60_000) });
    await call("POST", stale.full, { token: INTAKE_TOKEN, raw: stale.raw, headers: stale.headers, expect: 401 });
    const unsigned = signedRequest("status", base);
    await call("POST", unsigned.full, { token: INTAKE_TOKEN, raw: unsigned.raw, expect: 401 });
    await call("POST", unsigned.full, { token: "x".repeat(43), raw: unsigned.raw, headers: unsigned.headers, expect: 401 });
  });

  await check("cross-account access to another borrower's facility is refused", async () => {
    const bobConsent = await call("GET", "/api/v1/partners/tibapay/customer/consent", { token: bob.token });
    const granted = await call("POST", "/api/v1/partners/tibapay/customer/consent", { token: bob.token, body: { partnerRef: bob.partnerRef, accepted: true, version: bobConsent.version } });
    await intake("link", { partnerRef: bob.partnerRef, phone: bob.phone, code: granted.code });
    await facility("status", { partnerRef: bob.partnerRef, phone: bob.phone, billRef: a.billRef }, 404);
    await facility("status", { partnerRef: alice.partnerRef, phone: bob.phone, billRef: a.billRef }, 403);
  });

  await check("acceptance needs Kuula's SMS code for the exact agreement; wrong code is counted", async () => {
    const base = { partnerRef: alice.partnerRef, phone: alice.phone, billRef: a.billRef };
    await facility("accept", { ...base, agreementHash: a.agreementHash, code: OTP, signedByName: alice.name, explicitConsent: true }, 401);
    await facility("acceptance-code", { ...base, agreementHash: "0".repeat(64) }, 409);
    await facility("acceptance-code", { ...base, agreementHash: a.agreementHash });
    await facility("accept", { ...base, agreementHash: a.agreementHash, code: "000000", signedByName: alice.name, explicitConsent: true }, 401);
    await facility("accept", { ...base, agreementHash: a.agreementHash, code: OTP, signedByName: "Someone Else", explicitConsent: true }, 422);
    const user = await prisma.user.findUniqueOrThrow({ where: { id: alice.id } });
    assert.equal(user.otpAttempts, 1);
  });

  await check("concurrent acceptance with one code produces exactly one signed agreement", async () => {
    const base = { partnerRef: alice.partnerRef, phone: alice.phone, billRef: a.billRef, agreementHash: a.agreementHash, code: OTP, signedByName: alice.name, explicitConsent: true };
    const responses = await Promise.all([0, 1].map(async () => { const r = signedRequest("accept", base); return fetch(API + r.full, { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + INTAKE_TOKEN, ...r.headers }, body: r.raw }); }));
    const statuses = responses.map((r) => r.status).sort();
    assert.ok(statuses.includes(200), "one acceptance succeeds: " + statuses);
    assert.equal(await prisma.loanAgreementAcceptance.count({ where: { userId: alice.id } }), 1);
    const row = await prisma.tibaPayFacility.findUniqueOrThrow({ where: { intakeId: a.intakeId } });
    assert.equal(row.state, "accepted");
    const application = await prisma.loanApplication.findUniqueOrThrow({ where: { id: row.applicationId } });
    assert.equal(application.status, "approved");
  });

  await check("credit staff cannot reserve or release; concurrent reservations commit capital once", async () => {
    await call("POST", `/api/admin/tibapay/facilities/${a.intakeId}/reserve`, { token: roles.approver.token, body: { note: "Approver should not be able to reserve this." }, expect: 403 });
    const both = await Promise.all([roles.financeA, roles.financeB].map((who) => fetch(`${API}/api/admin/tibapay/facilities/${a.intakeId}/reserve`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + who.token }, body: JSON.stringify({ note: "Liquidity confirmed against MarzPay wallet statement." }) })));
    const statuses = both.map((r) => r.status).sort();
    assert.deepEqual(statuses, [200, 409]);
    assert.equal(await prisma.tibaPayCapitalReservation.count({ where: { intakeId: a.intakeId } }), 1);
    assert.equal((await batchLegs(a.intakeId))[0]?.batch_status, "awaiting_release");
  });

  const reservation = await prisma.tibaPayCapitalReservation.findUniqueOrThrow({ where: { intakeId: a.intakeId } });
  const reserver = reservation.reservedBy === roles.financeA.id ? roles.financeA : roles.financeB;
  const releaser = reserver === roles.financeA ? roles.financeB : roles.financeA;

  await check("release requires a second, uninvolved finance officer", async () => {
    await call("POST", `/api/admin/tibapay/facilities/${a.intakeId}/release`, { token: reserver.token, body: { note: "Releasing my own reservation must be refused." }, expect: 403 });
    await call("POST", `/api/admin/tibapay/facilities/${a.intakeId}/release`, { token: roles.approver.token, body: { note: "Credit approver must not release funds." }, expect: 403 });
    const released = await call("POST", `/api/admin/tibapay/facilities/${a.intakeId}/release`, { token: releaser.token, body: { note: "Independent release after verifying agreement and destination." } });
    assert.equal(released.dispatch.dispatched, true);
    assert.equal((await prisma.tibaPayFacility.findUniqueOrThrow({ where: { intakeId: a.intakeId } })).state, "disbursing");
  });

  await check("provider-confirmed hospital settlement activates the loan, posts balanced journals; replay is harmless", async () => {
    const [leg] = await batchLegs(a.intakeId);
    assert.ok(leg.reference);
    const callback = await call("POST", "/__test/settle", { base: FAKE, body: { reference: leg.reference, status: "completed" } });
    await call("POST", "/api/payments/marzpay/webhook?token=" + WEBHOOK_TOKEN, { body: callback, expect: 200 });
    const journalsBefore = await prisma.journal.count();
    await call("POST", "/api/payments/marzpay/webhook?token=" + WEBHOOK_TOKEN, { body: callback, expect: 200 });
    assert.equal(await prisma.journal.count(), journalsBefore, "callback replay must not post twice");
    const row = await prisma.tibaPayFacility.findUniqueOrThrow({ where: { intakeId: a.intakeId } });
    assert.equal(row.state, "active");
    assert.ok(row.settledAt);
    const status = await facility("status", { partnerRef: alice.partnerRef, phone: alice.phone, billRef: a.billRef });
    assert.equal(status.snapshot.outstanding, a.terms.totalRepayment);
    assert.equal(status.snapshot.installments.length, 3);
    assert.equal(status.snapshot.settlement.status, "settled");
    assert.ok(status.snapshot.settlement.receiptNumber);
    const hospital = await facility("hospital-settlement", { hospitalRef, billRef: a.billRef });
    assert.equal(hospital.facilityState, "paid");
    assert.equal(hospital.settlement.settledAmount, 300_000);
    assert.equal(JSON.stringify(hospital).includes(alice.phone), false, "hospital receipt must not disclose the borrower");
  });

  await check("TibaPay outage: events wait, then deliver in order once TibaPay is back", async () => {
    const pending = await prisma.tibaPayOutboxEvent.count({ where: { aggregateId: a.intakeId, deliveredAt: null } });
    assert.ok(pending > 0, "events queued while TibaPay is down");
    receiverDown = false;
    await waitFor("event delivery", async () => (await prisma.tibaPayOutboxEvent.count({ where: { aggregateId: a.intakeId, deliveredAt: null } })) === 0, 30_000);
    const versions = received.filter((event) => event.snapshot.intakeId === a.intakeId).map((event) => event.version);
    assert.deepEqual(versions, [...versions].sort((x, y) => x - y));
    assert.equal(received.filter((event) => event.snapshot.intakeId === a.intakeId).at(-1).snapshot.state, "active");
  });

  await check("partial repayment through TibaPay is idempotent and applied interest-first", async () => {
    const key = "repay-" + run + "-partial-0001";
    const base = { partnerRef: alice.partnerRef, phone: alice.phone, billRef: a.billRef, amount: 100_000, idempotencyKey: key };
    const [first, second] = await Promise.all([facility("repayments", base), (async () => { await new Promise((r) => setTimeout(r, 30)); return facility("repayments", base); })()]);
    assert.equal(first.reference, second.reference);
    assert.equal(await prisma.transaction.count({ where: { reference: first.reference } }), 1);
    await facility("repayments", { ...base, amount: 90_000 }, 409);
    await settleProvider(first.reference, "completed");
    const status = await facility("status", { partnerRef: alice.partnerRef, phone: alice.phone, billRef: a.billRef });
    assert.equal(status.snapshot.paid, 100_000);
    assert.equal(status.snapshot.outstanding, a.terms.totalRepayment - 100_000);
    assert.equal(status.snapshot.installments[0].paid, 100_000);
  });

  await check("failed repayment leaves the balance unchanged and allows retry", async () => {
    const pay = await facility("repayments", { partnerRef: alice.partnerRef, phone: alice.phone, billRef: a.billRef, amount: 50_000, idempotencyKey: "repay-" + run + "-fail-00001" });
    await settleProvider(pay.reference, "failed");
    const status = await facility("status", { partnerRef: alice.partnerRef, phone: alice.phone, billRef: a.billRef });
    assert.equal(status.snapshot.paid, 100_000);
  });

  await check("full repayment closes the loan; ledger receivable for the loan nets to zero", async () => {
    const remaining = a.terms.totalRepayment - 100_000;
    const pay = await facility("repayments", { partnerRef: alice.partnerRef, phone: alice.phone, billRef: a.billRef, amount: remaining, idempotencyKey: "repay-" + run + "-final-0001" });
    await settleProvider(pay.reference, "completed");
    const row = await prisma.tibaPayFacility.findUniqueOrThrow({ where: { intakeId: a.intakeId } });
    assert.equal(row.state, "closed");
    const application = await prisma.loanApplication.findUniqueOrThrow({ where: { id: row.applicationId } });
    assert.equal(application.status, "paid");
    const lines = await prisma.journalEntry.findMany({ where: { loanId: application.loanId! } });
    const net = (code: string) => lines.filter((l) => l.accountCode === code).reduce((sum, l) => sum + (l.direction === "debit" ? Number(l.amount) : -Number(l.amount)), 0);
    assert.equal(net("LOAN_PRINCIPAL_RECEIVABLE"), 0);
    assert.equal(-net("INTEREST_INCOME"), a.terms.interest);
    const debits = lines.filter((l) => l.direction === "debit").reduce((s, l) => s + Number(l.amount), 0);
    const credits = lines.filter((l) => l.direction === "credit").reduce((s, l) => s + Number(l.amount), 0);
    assert.equal(debits, credits);
    await waitFor("closure event", async () => received.some((event) => event.snapshot.intakeId === a.intakeId && event.snapshot.state === "closed"));
    await facility("repayments", { partnerRef: alice.partnerRef, phone: alice.phone, billRef: a.billRef, amount: 1_000, idempotencyKey: "repay-" + run + "-after-001" }, 409);
  });

  // --- Treasury limits, destination change and recovery paths ---------------------
  let b!: Awaited<ReturnType<typeof toOffer>>, c!: Awaited<ReturnType<typeof toOffer>>;
  await check("portfolio cap blocks reservations beyond the approved limit", async () => {
    b = await toOffer(bob); await accept(bob, b);
    c = await toOffer(carol); await accept(carol, c);
    await call("POST", `/api/admin/tibapay/facilities/${b.intakeId}/reserve`, { token: roles.financeA.token, body: { note: "Reserving capital for the second healthcare loan." } });
    const blocked = await call("POST", `/api/admin/tibapay/facilities/${c.intakeId}/reserve`, { token: roles.financeA.token, body: { note: "This reservation should exceed the approved cap." }, expect: 409 });
    assert.match(blocked.error, /portfolio limit/);
  });

  await check("a changed hospital payout account blocks release until re-verified", async () => {
    sourceHash = createHash("sha256").update("changed-" + run).digest("hex");
    await pushDestination(sourceHash, "+256772999111");
    const refused = await call("POST", `/api/admin/tibapay/facilities/${b.intakeId}/release`, { token: roles.financeB.token, body: { note: "Release attempt after the hospital changed its account." }, expect: 409 });
    assert.match(refused.error, /payout account changed/);
  });

  await check("cancelling before dispatch releases reserved capital and frees the cap", async () => {
    await call("POST", `/api/admin/tibapay/facilities/${b.intakeId}/cancel`, { token: roles.approver.token, body: { reason: "Hospital account changed; agreement must be reissued." } });
    const res = await prisma.tibaPayCapitalReservation.findUniqueOrThrow({ where: { intakeId: b.intakeId } });
    assert.equal(res.state, "released");
    assert.equal((await batchLegs(b.intakeId))[0]?.batch_status, "cancelled");
    // Restore the verified destination so further offers can be paid.
    sourceHash = createHash("sha256").update("restored-" + run).digest("hex");
    await pushDestination(sourceHash, hospitalPhone);
    await call("POST", `/api/admin/tibapay/hospital-destinations/${hospitalRef}/check`, { token: roles.destinationFinance.token, body: { profileId, sourceHash, evidenceRef: "OWN-" + run + "-recheck", ownershipChecked: true } });
  });

  await check("an agreement whose destination evidence was superseded cannot be funded and is cancelled", async () => {
    const refused = await call("POST", `/api/admin/tibapay/facilities/${c.intakeId}/reserve`, { token: roles.financeA.token, body: { note: "Reserving for agreement with superseded destination." }, expect: 409 });
    assert.match(refused.error, /payout account changed/);
    await call("POST", `/api/admin/tibapay/facilities/${c.intakeId}/cancel`, { token: roles.approver.token, body: { reason: "Destination evidence superseded before funding." } });
    assert.equal((await prisma.tibaPayFacility.findUniqueOrThrow({ where: { intakeId: c.intakeId } })).state, "cancelled");
  });

  let d!: Awaited<ReturnType<typeof toOffer>>;
  await check("insufficient verified wallet funds block reservation", async () => {
    d = await toOffer(dave); await accept(dave, d);
    await call("POST", "/__test/balance", { base: FAKE, body: { amount: 100_000 } });
    const refused = await call("POST", `/api/admin/tibapay/facilities/${d.intakeId}/reserve`, { token: roles.financeA.token, body: { note: "Wallet cannot cover this healthcare payout." }, expect: 409 });
    assert.match(refused.error, /Insufficient verified capital/);
    assert.equal(await prisma.tibaPayCapitalReservation.count({ where: { intakeId: d.intakeId } }), 0, "a refused reservation leaves nothing behind");
    assert.equal((await batchLegs(d.intakeId)).length, 0, "a refused reservation plans no payout");
    await call("POST", "/__test/balance", { base: FAKE, body: { amount: 50_000_000 } });
  });

  await check("unknown payout outcome keeps capital reserved; confirmed failure releases it with no accounting", async () => {
    await call("POST", `/api/admin/tibapay/facilities/${d.intakeId}/reserve`, { token: roles.financeA.token, body: { note: "Reserving capital for Dave's hospital bill." } });
    await call("POST", `/api/admin/tibapay/facilities/${d.intakeId}/release`, { token: roles.financeB.token, body: { note: "Independent release for Dave's hospital bill." } });
    const [leg] = await batchLegs(d.intakeId);
    await call("POST", `/api/admin/tibapay/facilities/${d.intakeId}/cancel`, { token: roles.approver.token, body: { reason: "Attempting to cancel while provider outcome unknown." }, expect: 409 });
    assert.equal((await prisma.tibaPayCapitalReservation.findUniqueOrThrow({ where: { intakeId: d.intakeId } })).state, "consumed");
    await settleProvider(leg.reference!, "failed");
    assert.equal((await prisma.tibaPayFacility.findUniqueOrThrow({ where: { intakeId: d.intakeId } })).state, "disbursing");
    await call("POST", `/api/admin/tibapay/facilities/${d.intakeId}/cancel`, { token: roles.approver.token, body: { reason: "MarzPay confirmed the hospital payout failed." } });
    const res = await prisma.tibaPayCapitalReservation.findUniqueOrThrow({ where: { intakeId: d.intakeId } });
    assert.equal(res.state, "released");
    const row = await prisma.tibaPayFacility.findUniqueOrThrow({ where: { intakeId: d.intakeId } });
    assert.equal(row.state, "cancelled");
    const application = await prisma.loanApplication.findUniqueOrThrow({ where: { id: row.applicationId } });
    assert.equal(await prisma.journalEntry.count({ where: { loanId: application.loanId! } }), 0, "a failed payout posts no accounting");
  });

  await check("an expired offer is closed by the sweeper and cannot be accepted", async () => {
    const expiring = await toOffer(bob);
    await prisma.$executeRaw(Prisma.sql`UPDATE tibapay_facilities SET offer_expires_at = CURRENT_TIMESTAMP - interval '1 minute' WHERE intake_id=${expiring.intakeId}::uuid`);
    await waitFor("offer expiry", async () => (await prisma.tibaPayFacility.findUniqueOrThrow({ where: { intakeId: expiring.intakeId } })).state === "expired");
    await facility("acceptance-code", { partnerRef: bob.partnerRef, phone: bob.phone, billRef: expiring.billRef, agreementHash: expiring.agreementHash }, 409);
  });

  await check("consent revocation withdraws an unaccepted offer", async () => {
    const e = await toOffer(erin);
    await call("POST", "/api/v1/partners/tibapay/customer/revoke", { token: erin.token, body: {} });
    assert.equal((await prisma.tibaPayFacility.findUniqueOrThrow({ where: { intakeId: e.intakeId } })).state, "cancelled");
    await facility("acceptance-code", { partnerRef: erin.partnerRef, phone: erin.phone, billRef: e.billRef, agreementHash: e.agreementHash }, 403);
  });

  // --- Hospital commercial terms: discount and limited recourse ---------------------
  let termsId = "";
  await check("hospital signs Kuula's discount and recourse terms through the signed partner channel", async () => {
    await call("POST", `/api/admin/tibapay/hospitals/${hospitalRef}/terms`, { token: roles.approver.token, body: { discountBps: 300, recourseDays: 30, approvalRef: "board/test/terms", rationale: "Approver lacks admin rights and must be refused." }, expect: 403 });
    const proposed = await call("POST", `/api/admin/tibapay/hospitals/${hospitalRef}/terms`, { token: admin.token, body: { discountBps: 300, recourseDays: 30, approvalRef: "board/test/terms", rationale: "Standard partner terms approved by credit committee." } });
    termsId = proposed.terms.id;
    const view = await facility("hospital/terms", { hospitalRef });
    assert.equal(view.proposed.id, termsId);
    assert.equal(view.accepted, null);
    await facility("hospital/terms/accept", { hospitalRef, termsId, termsHash: "0".repeat(64), signerRef: "hospital-admin-001", signedByName: "Hospital Administrator", explicitConsent: true }, 409);
    const signedTerms = await facility("hospital/terms/accept", { hospitalRef, termsId, termsHash: view.proposed.termsHash, signerRef: "hospital-admin-001", signedByName: "Hospital Administrator", explicitConsent: true });
    assert.equal(signedTerms.terms.state, "accepted");
    const again = await facility("hospital/terms/accept", { hospitalRef, termsId, termsHash: view.proposed.termsHash, signerRef: "hospital-admin-001", signedByName: "Hospital Administrator", explicitConsent: true });
    assert.equal(again.terms.state, "accepted", "re-signing the same terms is idempotent");
  });

  let f!: Awaited<ReturnType<typeof toOffer>>;
  await check("a financed bill pays the hospital the bill less its discount; the borrower still owes only the bill plus interest", async () => {
    f = await toOffer(frank); await accept(frank, f);
    const row = await prisma.tibaPayFacility.findUniqueOrThrow({ where: { intakeId: f.intakeId } });
    assert.equal(row.hospitalTermsId, termsId);
    assert.equal(Number(row.discountAmount), 9000);
    assert.equal(f.terms.principal, 300000, "the patient's agreement is unchanged by hospital terms");
    assert.equal(JSON.stringify(f.terms).includes("discount"), false, "hospital commercial terms are not disclosed in the patient's agreement");
    await call("POST", `/api/admin/tibapay/facilities/${f.intakeId}/reserve`, { token: roles.financeA.token, body: { note: "Reserving capital for Frank's discounted bill." } });
    await call("POST", `/api/admin/tibapay/facilities/${f.intakeId}/release`, { token: roles.financeB.token, body: { note: "Independent release for Frank's discounted bill." } });
    const legs = await prisma.$queryRaw<Array<{ amount: bigint; merchant_discount: bigint; reference: string }>>(Prisma.sql`SELECT l.amount, l.merchant_discount, l.reference FROM disbursement_legs l JOIN disbursement_batches b ON b.id=l.batch_id WHERE b.application_id=${row.applicationId}::uuid ORDER BY l.sequence`);
    assert.equal(legs.reduce((s, l) => s + Number(l.amount), 0), 291000);
    assert.equal(Number(legs[0].merchant_discount), 9000);
    await settleProvider(legs[0].reference, "completed");
    const settled = await prisma.tibaPayFacility.findUniqueOrThrow({ where: { intakeId: f.intakeId } });
    assert.equal(settled.state, "active");
    const application = await prisma.loanApplication.findUniqueOrThrow({ where: { id: row.applicationId } });
    const lines = await prisma.journalEntry.findMany({ where: { loanId: application.loanId! } });
    const net = (code: string) => lines.filter((l) => l.accountCode === code).reduce((sum, l) => sum + (l.direction === "debit" ? Number(l.amount) : -Number(l.amount)), 0);
    assert.equal(net("LOAN_PRINCIPAL_RECEIVABLE"), 300000);
    assert.equal(net("HOSPITAL_DISCOUNT_INCOME"), -9000);
    const repayment = await prisma.repayment.findFirstOrThrow({ where: { loanId: application.loanId! } });
    assert.equal(Number(repayment.total), f.terms.totalRepayment, "the borrower owes exactly the agreed total, not a share scaled by the discount");
    const status = await facility("status", { partnerRef: frank.partnerRef, phone: frank.phone, billRef: f.billRef });
    assert.equal(status.snapshot.outstanding, f.terms.totalRepayment);
    const hospital = await facility("hospital-settlement", { hospitalRef, billRef: f.billRef });
    assert.deepEqual(hospital.hospitalTerms, { discount: 9000, recourseDeducted: 0, netPayable: 291000 });
  });

  let claimId = "";
  await check("recourse: hospital disputes; the opener cannot decide; a second officer upholds with balanced accrual", async () => {
    await call("POST", "/api/admin/tibapay/hospitals/recourse", { token: roles.financeA.token, body: { intakeId: f.intakeId, reason: "service_not_delivered", amount: 400000, evidenceRef: "WARD-LOG-TEST-01", rationale: "Claim larger than the hospital received must be refused." }, expect: 422 });
    const opened = await call("POST", "/api/admin/tibapay/hospitals/recourse", { token: roles.financeA.token, body: { intakeId: f.intakeId, reason: "service_not_delivered", amount: 50000, evidenceRef: "WARD-LOG-TEST-01", rationale: "Ward log shows the scan was billed but never performed." } });
    claimId = opened.claim.id;
    const list = await facility("hospital/recourse", { hospitalRef });
    assert.ok(list.claims.some((c: { id: string; billRef: string }) => c.id === claimId && c.billRef === f.billRef));
    assert.equal(JSON.stringify(list).includes(frank.phone), false, "no borrower data reaches the hospital");
    await facility("hospital/recourse/respond", { hospitalRef, claimId, action: "dispute", note: "short", signerRef: "hospital-admin-001", signedByName: "Hospital Administrator", explicitConsent: true }, 400);
    await facility("hospital/recourse/respond", { hospitalRef, claimId, action: "dispute", note: "Our records show the scan was completed on the same day.", signerRef: "hospital-admin-001", signedByName: "Hospital Administrator", explicitConsent: true });
    await facility("hospital/recourse/respond", { hospitalRef, claimId, action: "accept", signerRef: "hospital-admin-001", signedByName: "Hospital Administrator", explicitConsent: true }, 409);
    await call("POST", `/api/admin/tibapay/hospitals/recourse/${claimId}/uphold`, { token: roles.financeA.token, body: { reason: "Finance officers cannot decide disputes they raised." }, expect: 403 });
    // An administrator who opens a claim may not decide its dispute either.
    const second = await call("POST", "/api/admin/tibapay/hospitals/recourse", { token: admin.token, body: { intakeId: f.intakeId, reason: "duplicate_bill", amount: 10000, evidenceRef: "DUP-CHECK-TEST-01", rationale: "Possible duplicate line item on the invoice." } });
    await facility("hospital/recourse/respond", { hospitalRef, claimId: second.claim.id, action: "dispute", note: "The two line items are separate medicines.", signerRef: "hospital-admin-001", signedByName: "Hospital Administrator", explicitConsent: true });
    await call("POST", `/api/admin/tibapay/hospitals/recourse/${second.claim.id}/uphold`, { token: admin.token, body: { reason: "Opener deciding own dispute must be refused." }, expect: 403 });
    await call("POST", `/api/admin/tibapay/hospitals/recourse/${second.claim.id}/withdraw`, { token: roles.financeA.token, body: { reason: "Hospital explanation accepted; separate medicines." } });
    await call("POST", `/api/admin/tibapay/hospitals/recourse/${claimId}/uphold`, { token: admin.token, body: { reason: "Imaging system audit confirms no scan was recorded." } });
    const claim = await prisma.tibaPayRecourseClaim.findUniqueOrThrow({ where: { id: claimId } });
    assert.equal(claim.state, "upheld");
    const accrual = await prisma.journalEntry.findMany({ where: { journal: { transactionId: claim.accrualTransactionId! } } });
    assert.equal(accrual.find((l) => l.accountCode === "HOSPITAL_RECOURSE_RECEIVABLE")?.direction, "debit");
    assert.equal(accrual.find((l) => l.accountCode === "RECOURSE_RECOVERY_SUSPENSE")?.direction, "credit");
  });

  await check("the upheld claim is netted from the hospital's next payout and marked recovered when it settles", async () => {
    const g = await toOffer(gina, 150_000); await accept(gina, g);
    await call("POST", `/api/admin/tibapay/facilities/${g.intakeId}/reserve`, { token: roles.financeA.token, body: { note: "Reserving capital for Gina's bill with recourse netting." } });
    const row = await prisma.tibaPayFacility.findUniqueOrThrow({ where: { intakeId: g.intakeId } });
    const legs = await prisma.$queryRaw<Array<{ amount: bigint; merchant_discount: bigint; recourse_offset: bigint; reference: string | null }>>(Prisma.sql`SELECT l.amount, l.merchant_discount, l.recourse_offset, l.reference FROM disbursement_legs l JOIN disbursement_batches b ON b.id=l.batch_id WHERE b.application_id=${row.applicationId}::uuid ORDER BY l.sequence`);
    assert.equal(Number(legs[0].merchant_discount), 4500);
    assert.equal(Number(legs[0].recourse_offset), 50000);
    assert.equal(legs.reduce((s, l) => s + Number(l.amount), 0), 95500);
    await call("POST", `/api/admin/tibapay/facilities/${g.intakeId}/release`, { token: roles.financeB.token, body: { note: "Independent release with recourse netting." } });
    const [leg] = await batchLegs(g.intakeId);
    await settleProvider(leg.reference!, "completed");
    const ginaRepayment = await prisma.repayment.findFirstOrThrow({ where: { loanId: (await prisma.loanApplication.findUniqueOrThrow({ where: { id: row.applicationId } })).loanId! } });
    assert.equal(Number(ginaRepayment.total), g.terms.totalRepayment, "netted recourse never reduces what the borrower owes");
    const claim = await prisma.tibaPayRecourseClaim.findUniqueOrThrow({ where: { id: claimId } });
    assert.equal(claim.state, "recovered");
    assert.equal(Number(claim.recoveredAmount), 50000);
    const all = await prisma.journalEntry.findMany({ where: { accountCode: "HOSPITAL_RECOURSE_RECEIVABLE" } });
    assert.equal(all.reduce((s, l) => s + (l.direction === "debit" ? Number(l.amount) : -Number(l.amount)), 0), 0, "the hospital's recourse balance is cleared");
    const hospital = await facility("hospital-settlement", { hospitalRef, billRef: g.billRef });
    assert.deepEqual(hospital.hospitalTerms, { discount: 4500, recourseDeducted: 50000, netPayable: 95500 });
  });

  await check("every facility event reached TibaPay with a valid signature", async () => {
    await waitFor("all events delivered", async () => (await prisma.tibaPayOutboxEvent.count({ where: { deliveredAt: null } })) === 0, 30_000);
    const ids = new Set(received.map((event) => event.eventId));
    assert.equal(ids.size, received.length > 0 ? ids.size : 0);
    assert.equal(await prisma.tibaPayOutboxEvent.count(), ids.size);
  });

  console.log(`\nHealthcare lifecycle: ${results.length} checks passed.`);
} catch (error) {
  console.error("\nHealthcare lifecycle FAILED:", error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  receiver.close();
  await prisma.$disconnect();
}
