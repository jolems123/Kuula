import test from "node:test";
import assert from "node:assert/strict";
import { signRequest, verifySignature } from "./tibapay-signing.js";
import { agreementHash, buildAgreementTerms, installmentView, originationConfig, readProposalTerms, settlementEnabled, assertApplicationMatchesAgreement } from "./tibapay-facility.js";
import { backoffMs, eventsEndpoint } from "./tibapay-outbox.js";
import { hashTerms } from "./tibapay-proposal.js";

const secret = "s".repeat(43);
const other = "o".repeat(43);

test("signatures match TibaPay byte for byte (shared vector)", () => {
  const signed = signRequest("v".repeat(43), { method: "POST", path: "/api/integrations/kuula/events", body: '{"eventId":"x"}', now: new Date("2026-12-10T08:00:00Z"), nonce: "fixed-nonce-value-0123456789" });
  assert.equal(signed.signature, "ae81d0c7315e7f7522d7e56dae91c185c989f8971470b88290113a2c14076b26");
});

test("signatures bind method, path and body, expire, and reject reuse of another secret", () => {
  const body = JSON.stringify({ amount: 1000 });
  const now = new Date("2026-12-10T10:00:00Z");
  const signed = signRequest(secret, { method: "POST", path: "/api/v1/partners/tibapay/facility/accept", body, now });
  const base = { timestamp: signed.timestamp, nonce: signed.nonce, signature: signed.signature, method: "POST", path: "/api/v1/partners/tibapay/facility/accept", body, now };
  assert.equal(verifySignature(secret, base).ok, true);
  assert.deepEqual(verifySignature(other, base), { ok: false, reason: "mismatch" });
  assert.deepEqual(verifySignature(secret, { ...base, body: JSON.stringify({ amount: 1001 }) }), { ok: false, reason: "mismatch" });
  assert.deepEqual(verifySignature(secret, { ...base, path: "/api/v1/partners/tibapay/facility/status" }), { ok: false, reason: "mismatch" });
  assert.deepEqual(verifySignature(secret, { ...base, method: "GET" }), { ok: false, reason: "mismatch" });
  assert.deepEqual(verifySignature(secret, { ...base, now: new Date(now.getTime() + 301_000) }), { ok: false, reason: "stale" });
  assert.deepEqual(verifySignature(undefined, base), { ok: false, reason: "not_configured" });
  assert.deepEqual(verifySignature(secret, { ...base, signature: undefined }), { ok: false, reason: "missing" });
  assert.deepEqual(verifySignature(secret, { ...base, nonce: "short" }), { ok: false, reason: "malformed" });
});

const fullEnv = {
  TIBAPAY_PARTNER_ENABLED: "true", TIBAPAY_INTAKE_ENABLED: "true", TIBAPAY_REVIEW_ENABLED: "true", TIBAPAY_LEGACY_SYNC_ENABLED: "true", TIBAPAY_PROPOSAL_ENABLED: "true",
  TIBAPAY_ORIGINATION_ENABLED: "true", TIBAPAY_REVIEW_POLICY_VERSION: "policy-1", TIBAPAY_REVIEW_ANNUAL_RATE_BPS: "2400", TIBAPAY_REVIEW_MAX_PRINCIPAL_UGX: "2000000",
  TIBAPAY_REVIEW_MAX_EXPOSURE_UGX: "5000000", TIBAPAY_REVIEW_MIN_TERM_DAYS: "30", TIBAPAY_AGREEMENT_VERSION: "agreement-1", TIBAPAY_AGREEMENT_APPROVAL_REF: "board/2026/01",
  TIBAPAY_OFFER_VALIDITY_HOURS: "24", TIBAPAY_PORTFOLIO_CAP_UGX: "10000000",
} as NodeJS.ProcessEnv;

test("every approved setting is required; nothing defaults", () => {
  assert.equal(originationConfig(fullEnv).portfolioCap, 10_000_000);
  for (const key of ["TIBAPAY_ORIGINATION_ENABLED", "TIBAPAY_AGREEMENT_VERSION", "TIBAPAY_AGREEMENT_APPROVAL_REF", "TIBAPAY_OFFER_VALIDITY_HOURS", "TIBAPAY_PORTFOLIO_CAP_UGX", "TIBAPAY_REVIEW_ANNUAL_RATE_BPS", "TIBAPAY_PROPOSAL_ENABLED"]) {
    const env = { ...fullEnv }; delete env[key];
    assert.throws(() => originationConfig(env), Error, key + " must be required");
  }
  assert.throws(() => originationConfig({ ...fullEnv, TIBAPAY_OFFER_VALIDITY_HOURS: "0" }));
  assert.throws(() => originationConfig({ ...fullEnv, TIBAPAY_REVIEW_ANNUAL_RATE_BPS: "9000" }), Error, "rate above the compliance cap is refused");
});

test("settlement needs its own switch and Kuula's real-money switch", () => {
  assert.equal(settlementEnabled(fullEnv), false);
  assert.equal(settlementEnabled({ ...fullEnv, TIBAPAY_SETTLEMENT_ENABLED: "true" }), false);
  assert.equal(settlementEnabled({ ...fullEnv, TIBAPAY_SETTLEMENT_ENABLED: "true", REAL_MONEY_ENABLED: "true" }), true);
});

const proposal = {
  version: "tibapay-proposal-v1", lender: "Kuula Microfinance Company Limited", currency: "UGX", billRef: "BILL-0001", hospitalRef: "HOSP-0001", policyVersion: "policy-1",
  principal: 300000, installments: 3, annualNominalRateBps: 2400, fees: 0, total: 312000,
  schedule: [{ month: 1, principal: 100000, interest: 6000, total: 106000 }, { month: 2, principal: 100000, interest: 4000, total: 104000 }, { month: 3, principal: 100000, interest: 2000, total: 102000 }],
  notice: "non-binding",
};

test("proposal terms must reconcile exactly; tampering is refused", () => {
  assert.equal(readProposalTerms(proposal).total, 312000);
  assert.throws(() => readProposalTerms({ ...proposal, total: 311000 }));
  assert.throws(() => readProposalTerms({ ...proposal, fees: 500 }));
  assert.throws(() => readProposalTerms({ ...proposal, lender: "TibaPay" }));
  assert.throws(() => readProposalTerms({ ...proposal, schedule: proposal.schedule.slice(0, 2) }));
  assert.throws(() => readProposalTerms({ ...proposal, schedule: [{ ...proposal.schedule[0], total: 1 }, ...proposal.schedule.slice(1)] }));
});

const destination = { sourceHash: "a".repeat(64), maskedAccount: "****1234", network: "mtn", profileId: "00000000-0000-4000-8000-000000000001" };
function agreement() {
  return buildAgreementTerms({ proposalTerms: proposal, proposalHash: hashTerms(proposal), applicationId: "app-1", agreementNumber: "KL-1", borrowerName: "Test Borrower", borrowerId: "user-1", offerExpiresAt: new Date("2026-12-11T00:00:00Z"), agreementVersion: "agreement-1", approvalRef: "board/2026/01", destination });
}

test("the binding agreement is the approved proposal: same principal, schedule and rate, paid to the hospital", () => {
  const terms = agreement();
  assert.equal(terms.lender, "Kuula Microfinance Company Limited");
  assert.equal(terms.principal, 300000);
  assert.equal(terms.interest, 12000);
  assert.equal(terms.fees, 0);
  assert.equal(terms.termDays, 90);
  assert.equal(terms.disbursement.borrowerReceivesCash, false);
  assert.deepEqual(terms.schedule.map((row) => row.dueDaysAfterSettlement), [30, 60, 90]);
  assert.equal(agreementHash(terms), agreementHash(JSON.parse(JSON.stringify(terms))));
  assert.notEqual(agreementHash(terms), agreementHash({ ...terms, principal: 300001 }));
  assertApplicationMatchesAgreement(terms, { amount: 300000n, total: 312000n, interest: 12000n, termDays: 90, serviceFee: 0n });
  assert.throws(() => assertApplicationMatchesAgreement(terms, { amount: 300000n, total: 312000n, interest: 12000n, termDays: 90, serviceFee: 1000n }));
  assert.throws(() => assertApplicationMatchesAgreement(terms, { amount: 310000n, total: 312000n, interest: 12000n, termDays: 90, serviceFee: 0n }));
});

test("installments: nothing is due before settlement; payments apply in order; overdue is exact", () => {
  const terms = agreement();
  const before = installmentView(terms, null, 0);
  assert.ok(before.installments.every((row) => row.status === "not_started" && row.dueDate === null));
  const settled = new Date("2026-01-01T00:00:00Z");
  const day = 86_400_000;
  const partly = installmentView(terms, settled, 150000, new Date(settled.getTime() + 61 * day));
  assert.deepEqual(partly.installments.map((row) => [row.status, row.paid]), [["paid", 106000], ["overdue", 44000], ["scheduled", 0]]);
  assert.equal(partly.overdueAmount, 60000);
  assert.equal(partly.daysPastDue, 1);
  assert.equal(partly.nextDue?.installment, 2);
  const done = installmentView(terms, settled, 312000, new Date(settled.getTime() + 200 * day));
  assert.ok(done.installments.every((row) => row.status === "paid"));
  assert.equal(done.overdueAmount, 0);
  assert.equal(done.nextDue, null);
});

test("event delivery is pinned to TibaPay production over HTTPS with a distinct secret", () => {
  const env = { TIBAPAY_EVENTS_ENABLED: "true", TIBAPAY_EVENTS_ORIGIN: "https://api.tibapayapp.com", TIBAPAY_EVENTS_SIGNING_SECRET: secret, TIBAPAY_REQUEST_SIGNING_SECRET: other, NODE_ENV: "production" } as NodeJS.ProcessEnv;
  assert.equal(eventsEndpoint(env)?.href, "https://api.tibapayapp.com/api/integrations/kuula/events");
  assert.equal(eventsEndpoint({ ...env, TIBAPAY_EVENTS_ORIGIN: "https://evil.example" }), null);
  assert.equal(eventsEndpoint({ ...env, TIBAPAY_EVENTS_ORIGIN: "http://127.0.0.1:4555" }), null, "no loopback in production");
  assert.equal(eventsEndpoint({ ...env, TIBAPAY_REQUEST_SIGNING_SECRET: secret }), null, "secrets must differ");
  assert.equal(eventsEndpoint({ ...env, TIBAPAY_EVENTS_ENABLED: "false" }), null);
  assert.equal(backoffMs(1, { NODE_ENV: "production" } as NodeJS.ProcessEnv), 30_000);
  assert.equal(backoffMs(3, { NODE_ENV: "production" } as NodeJS.ProcessEnv), 120_000);
  assert.equal(backoffMs(30, { NODE_ENV: "production" } as NodeJS.ProcessEnv), 6 * 3_600_000);
  assert.equal(backoffMs(1, { NODE_ENV: "production", TIBAPAY_OUTBOX_BACKOFF_BASE_MS: "100" } as NodeJS.ProcessEnv), 30_000, "test cadence never applies in production");
});
