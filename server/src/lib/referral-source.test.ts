import test from "node:test";
import assert from "node:assert/strict";
import { normalizeReferralSource, parseReferralSource } from "./referral-source.js";
import { AppError } from "../middleware/error-handler.js";

test("accepts only allowlisted referral sources, case-insensitively", () => {
  assert.equal(parseReferralSource("tendlo"), "tendlo");
  assert.equal(parseReferralSource(" Tendlo "), "tendlo");
});

test("treats a missing or empty referral source as no referral", () => {
  for (const value of [undefined, null, "", "   "]) assert.equal(parseReferralSource(value), null);
});

test("rejects unknown or malformed referral sources with a 400", () => {
  for (const value of ["facebook", "tendlo.evil", "https://tendlo.com", "tendlo; DROP TABLE", 42, true, ["tendlo"], { ref: "tendlo" }]) {
    assert.throws(() => parseReferralSource(value), (error: unknown) => error instanceof AppError && error.statusCode === 400, String(value));
  }
});

test("lenient normalization never throws and never stores unknown values", () => {
  assert.equal(normalizeReferralSource("TENDLO"), "tendlo");
  for (const value of ["facebook", "", null, undefined, 7, {}]) assert.equal(normalizeReferralSource(value), null);
});
