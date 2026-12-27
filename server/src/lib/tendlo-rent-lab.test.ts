import test from "node:test";
import assert from "node:assert/strict";
import {
  labEconomics,
  labStatement,
  parseLabInputs,
  assertLabReference,
  reserveWithin,
  distinctMaker,
  type LabInputs,
} from "./tendlo-rent-lab.js";
const input: LabInputs = {
  monthlyRent: 500000,
  months: 12,
  discountBps: 1000,
  serviceBps: 300,
  annualCapitalBps: 1500,
  collectionBps: 300,
  payoutCost: 5000,
  monthlyOps: 10000,
  missedMonths: 1,
};
test("capital spread separates funding, provider and operating costs", () => {
  const q = labEconomics(input);
  assert.equal(q.advance, 5400000);
  assert.equal(q.payment, 515000);
  assert.equal(q.scheduled, 6180000);
  assert.equal(q.collectionCost, 185400);
  assert.equal(q.capitalCost, 438750);
  assert.equal(q.operations, 120000);
  assert.equal(q.projectedNet, 30850);
  assert.equal(q.stressCapitalOutstanding, 450000);
  assert.ok(q.stressNet < q.projectedNet);
  assert.equal(
    q.schedule.reduce((s, p) => s + p.illustrativePrincipal, 0),
    q.advance,
  );
});
test("integer rounding conserves all illustrative principal", () => {
  for (const months of [3, 6, 12])
    for (const rent of [1, 10123, 500001, 10000000]) {
      const q = labEconomics({ ...input, months, monthlyRent: rent, missedMonths: 0 });
      assert.equal(
        q.schedule.reduce((s, p) => s + p.illustrativePrincipal, 0),
        q.advance,
      );
      assert.equal(q.stressNet, q.projectedNet);
    }
});
test("strict scenario input rejects identifying or real-money fields", () => {
  for (const p of [
    { ...input, customerId: "private" },
    { ...input, monthlyRent: "500000" },
    { ...input, months: 1 },
    { ...input, missedMonths: 13 },
    { ...input, serviceBps: 1001 },
    { ...input, annualCapitalBps: -1 },
    { ...input, collectionBps: 1001 },
  ])
    assert.throws(() => parseLabInputs(p));
});
test("FIFO allocations conserve matched receipts and arrears only accrue for elapsed months", () => {
  const result = labStatement(515000, 12, 600000, 2);
  assert.equal(result.schedule[0].matched, 515000);
  assert.equal(result.schedule[1].matched, 85000);
  assert.equal(result.arrears, 430000);
  assert.equal(result.schedule[2].arrears, 0);
  assert.equal(result.schedule.reduce((s, m) => s + m.matched, 0) + result.unapplied, 600000);
  assert.equal(labStatement(515000, 3, 1600000, 3).unapplied, 55000);
});
test("capital reservations cannot exceed hypothetical cap and must be positive", () => {
  assert.equal(reserveWithin(6000000, 5400000, 600000), true);
  assert.equal(reserveWithin(6000000, 5400000, 600001), false);
  assert.equal(reserveWithin(6000000, 5400000, 0), false);
  assert.equal(reserveWithin(6000000, 7000000, 1), false);
  assert.equal(distinctMaker("a", "a"), false);
  assert.equal(distinctMaker("a", "b"), true);
});
test("only synthetic reference namespace is accepted", () => {
  assert.equal(assertLabReference("SIM-ABC-001"), "SIM-ABC-001");
  for (const ref of ["MTN-ABC-001", "SIM-1", "SIM-abc-001", "SIM-ABC_001", null])
    assert.throws(() => assertLabReference(ref));
});
