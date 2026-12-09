import test from "node:test";
import assert from "node:assert/strict";
import { partnerTokenMatches } from "./tibapay-partner-auth.js";

const token = "a".repeat(43);
test("partner credential requires a dedicated strong bearer token", () => {
  assert.equal(partnerTokenMatches("Bearer " + token, token), true);
  for (const invalid of [undefined, null, "", token, "Bearer short", "Bearer " + "b".repeat(43), ["Bearer " + token]]) {
    assert.equal(partnerTokenMatches(invalid, token), false);
  }
  assert.equal(partnerTokenMatches("Bearer short", "short"), false);
  assert.equal(partnerTokenMatches("Bearer " + token, undefined), false);
});
