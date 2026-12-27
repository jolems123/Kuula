import test from "node:test";
import assert from "node:assert/strict";
import { buildPilot, checks, parseProviderFixture, portfolioSummary } from "./tendlo-rent-pilot.js";
import type { LabInputs } from "./tendlo-rent-lab.js";
const assumptions: LabInputs = {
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
const evidence = Object.fromEntries(checks.map((k, i) => [k, "SIM-EVIDENCE-" + i]));
const input = {
  income: 2000000,
  essentials: 500000,
  existingDebt: 100000,
  buffer: 100000,
  maxRentBps: 4000,
  minResidual: 200000,
  tendloShareBps: 4000,
  evidence,
};
test("explicit policy, residual and exact positive net split are frozen", () => {
  const a = buildPilot(input, assumptions);
  assert.equal(a.snapshot.outcome, "test_policy_pass");
  assert.equal(a.snapshot.residual, 785000);
  assert.equal(a.snapshot.ratioBps, 2575);
  assert.equal(
    a.snapshot.hypotheticalSplit.tendlo + a.snapshot.hypotheticalSplit.kuula,
    a.snapshot.economics.projectedNet,
  );
  assert.equal(a.hash, buildPilot(input, assumptions).hash);
  assert.notEqual(a.hash, buildPilot({ ...input, tendloShareBps: 5000 }, assumptions).hash);
});
test("low affordability and non-positive economics result in a test hold", () => {
  assert.equal(buildPilot({ ...input, income: 1000000 }, assumptions).snapshot.outcome, "test_hold");
  const loss = buildPilot(input, { ...assumptions, discountBps: 0, serviceBps: 0 }).snapshot;
  assert.ok(loss.reasons.includes("nonpositive_projected_net"));
  assert.equal(loss.hypotheticalSplit.tendlo, 0);
  assert.equal(loss.hypotheticalSplit.kuula, 0);
  assert.ok(loss.hypotheticalSplit.loss < 0);
});
test("unknown fields, missing or duplicate references and invalid caps fail closed", () => {
  for (const invalid of [
    { ...input, customerId: "real" },
    { ...input, maxRentBps: 10001 },
    { ...input, income: 0 },
    { ...input, evidence: { ...evidence, product_scope: "real" } },
    { ...input, evidence: { ...evidence, product_scope: evidence.legal_contracts } },
    { ...input, evidence: { product_scope: "SIM-ABCDEF" } },
  ])
    assert.throws(() => buildPilot(invalid, assumptions));
});
const fixture = {
  eventId: "SIM-EVENT-01",
  reference: "SIM-RECEIPT-01",
  currency: "UGX",
  status: "success",
  amount: 515000,
};
test("provider fixtures are explicitly synthetic, amount and reference scoped, not settled by status alone", () => {
  const read = (x: unknown) => parseProviderFixture(x, fixture.reference, 515000);
  assert.equal(read(fixture).result, "test_match");
  assert.equal(read({ ...fixture, amount: 1 }).result, "test_mismatch");
  assert.equal(read({ ...fixture, status: "failed" }).result, "not_settled");
  assert.equal(read({ ...fixture, status: "pending" }).result, "not_settled");
  assert.notEqual(read(fixture).hash, read({ ...fixture, amount: 1 }).hash);
  for (const invalid of [
    { ...fixture, currency: "USD" },
    { ...fixture, reference: "SIM-WRONG" },
    { ...fixture, account: "private" },
    { ...fixture, eventId: "actual" },
  ])
    assert.throws(() => read(invalid));
});
test("portfolio counts all scenarios and labels receivables risk without inventing principal PAR", () => {
  const base = { monthlyPayment: 100, months: 3, matched: 50, asOf: 2, advance: 250 };
  const p = portfolioSummary([
    { ...base, status: "funded_test" },
    { ...base, status: "reserved" },
    { ...base, status: "completed_test", asOf: 3, matched: 300 },
    { ...base, status: "cancelled" },
  ]);
  assert.equal(p.scenarios, 4);
  assert.equal(p.funded, 1);
  assert.equal(p.reservedCapital, 250);
  assert.equal(p.arrears, 150);
  assert.equal(p.outstanding, 250);
  assert.equal(p.atRiskScheduled, 250);
  assert.equal(p.delinquencyBps, 10000);
  assert.equal(p.collected, 350);
  assert.equal(p.due, 500);
  assert.equal(portfolioSummary([]).delinquencyBps, null);
});
