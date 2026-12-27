import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";
import {
  parseIntake,
  intakeHash,
  requestedAdvance,
  verifyPartnerSignature,
  nextReviewStatus,
  VERSION,
  type Submission,
} from "./tendlo-rent-advance.js";

const ref = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const proposal: Submission = {
  action: "submit",
  reference: ref,
  version: VERSION,
  monthlyRent: 500000,
  months: 12,
  discountBps: 1000,
  feeBps: 300,
  trackedMonths: 12,
  verifiedMonths: 10,
};
test("valid Tendlo case is canonical and computes the capital request", () => {
  assert.deepEqual(parseIntake(proposal), proposal);
  assert.equal(requestedAdvance(proposal), 5400000);
  assert.equal(intakeHash(proposal), intakeHash({ ...proposal }));
  assert.notEqual(intakeHash(proposal), intakeHash({ ...proposal, months: 6 }));
});
test("reject unsupported terms, overclaimed verified months, identifying data and operation injection", () => {
  for (const value of [
    { ...proposal, months: 1 },
    { ...proposal, verifiedMonths: 13 },
    { ...proposal, phone: "private" },
    { ...proposal, feeBps: 1001 },
    { ...proposal, action: "disburse" },
    { ...proposal, monthlyRent: "500000" },
    { action: "withdraw", reference: ref, phone: "private" },
    { action: "status", reference: "invalid" },
  ])
    assert.throws(() => parseIntake(value));
});
test("authenticated requests reject changed bytes, stale timestamps and weak keys", () => {
  const ts = "1798390000000";
  const now = Number(ts);
  const body = Buffer.from(JSON.stringify(proposal));
  const secret = "a".repeat(64);
  const sig = createHmac("sha256", secret)
    .update("tendlo-rent-advance:v1:" + ts + ":")
    .update(body)
    .digest("hex");
  assert.equal(verifyPartnerSignature(secret, ts, sig, body, now), true);
  assert.equal(verifyPartnerSignature(secret, ts, sig, Buffer.from(body.toString() + " "), now), false);
  assert.equal(verifyPartnerSignature(secret, ts, sig, body, now + 300001), false);
  assert.equal(verifyPartnerSignature("short", ts, sig, body, now), false);
});
test("withdrawal requests contain only reference; scope review cannot approve credit or reopen", () => {
  assert.deepEqual(parseIntake({ action: "withdraw", reference: ref }), { action: "withdraw", reference: ref });
  assert.equal(nextReviewStatus("received", "scope_reviewed"), "scope_reviewed");
  assert.equal(nextReviewStatus("received", "not_supported"), "not_supported");
  for (const status of ["approved", "disbursed", "active", "withdrawn"])
    assert.equal(nextReviewStatus("received", status), null);
  assert.equal(nextReviewStatus("withdrawn", "scope_reviewed"), null);
});
