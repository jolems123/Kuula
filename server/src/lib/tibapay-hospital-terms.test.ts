import test from "node:test";
import assert from "node:assert/strict";
import { allocateRecourse, buildHospitalTerms, discountFor, parseRecourseClaim, parseTermsProposal, termsHash } from "./tibapay-hospital-terms.js";
import { linesFor } from "./ledger.js";

const balanced = (lines: Array<{ direction: string; amount: bigint }>) =>
  lines.filter((l) => l.direction === "debit").reduce((s, l) => s + l.amount, 0n) === lines.filter((l) => l.direction === "credit").reduce((s, l) => s + l.amount, 0n);
const sum = (lines: Array<{ accountCode: string; direction: string; amount: bigint }>, code: string) =>
  lines.filter((l) => l.accountCode === code).reduce((s, l) => s + (l.direction === "debit" ? l.amount : -l.amount), 0n);

test("proposals need explicit values within limits and an approval reference", () => {
  assert.deepEqual(parseTermsProposal({ discountBps: 300, recourseDays: 30, approvalRef: "board/2026/12" }), { discountBps: 300, recourseDays: 30, approvalRef: "board/2026/12" });
  for (const bad of [{}, { discountBps: 2001, recourseDays: 30, approvalRef: "board/2026/12" }, { discountBps: 300, recourseDays: 0, approvalRef: "board/2026/12" }, { discountBps: 300, recourseDays: 30 }, { discountBps: 2.5, recourseDays: 30, approvalRef: "board/2026/12" }]) {
    assert.throws(() => parseTermsProposal(bad as Record<string, unknown>));
  }
});

test("terms name Kuula, keep the discount off the patient's loan, and hash canonically", () => {
  const terms = buildHospitalTerms({ hospitalRef: "HOSP-0001", version: 1, discountBps: 300, recourseDays: 30, approvalRef: "board/2026/12" });
  assert.equal(terms.lender, "Kuula Microfinance Company Limited");
  assert.match(terms.clauses.settlement, /3\.00% discount/);
  assert.match(terms.clauses.patientPricing, /never added to the patient's loan/);
  assert.equal(termsHash(terms), termsHash(JSON.parse(JSON.stringify(terms))));
  assert.notEqual(termsHash(terms), termsHash({ ...terms, discountBps: 301 }));
});

test("discount rounds down so the hospital is never charged more than agreed", () => {
  assert.equal(discountFor(300000, 300), 9000);
  assert.equal(discountFor(333333, 300), 9999);
  assert.equal(discountFor(300000, 0), 0);
  assert.throws(() => discountFor(300000, 2500));
});

test("recourse netting recovers oldest claims first and always leaves a payable amount", () => {
  const plan = allocateRecourse([{ id: "a", outstanding: 50000 }, { id: "b", outstanding: 400000 }], 291000, 500);
  assert.equal(plan.offset, 290500);
  assert.deepEqual(plan.allocations, [{ claimId: "a", amount: 50000 }, { claimId: "b", amount: 240500 }]);
  assert.deepEqual(allocateRecourse([], 291000, 500), { allocations: [], offset: 0 });
  assert.equal(allocateRecourse([{ id: "a", outstanding: 1000 }], 400, 500).offset, 0, "below the provider minimum nothing is netted");
});

test("payout journals: borrower owes the full bill; discount is income; netted recourse clears the receivable", () => {
  const plain = linesFor({ type: "loan_disbursement_leg", amount: 300000n, providerFee: 1000n });
  assert.ok(balanced(plain));
  assert.equal(sum(plain, "LOAN_PRINCIPAL_RECEIVABLE"), 300000n, "existing payouts are unchanged");
  const withTerms = linesFor({ type: "loan_disbursement_leg", amount: 241000n, providerFee: 1000n, merchantDiscount: 9000n, recourseOffset: 50000n });
  assert.ok(balanced(withTerms));
  assert.equal(sum(withTerms, "LOAN_PRINCIPAL_RECEIVABLE"), 300000n);
  assert.equal(sum(withTerms, "HOSPITAL_DISCOUNT_INCOME"), -9000n);
  assert.equal(sum(withTerms, "HOSPITAL_RECOURSE_RECEIVABLE"), -50000n);
  assert.equal(sum(withTerms, "MOBILE_MONEY_CLEARING"), -242000n, "the wallet moves only cash sent plus the provider fee");
  const accrual = linesFor({ type: "hospital_recourse_accrual", amount: 50000n });
  assert.ok(balanced(accrual));
  assert.equal(sum(accrual, "HOSPITAL_RECOURSE_RECEIVABLE"), 50000n);
  assert.equal(sum(accrual, "RECOURSE_RECOVERY_SUSPENSE"), -50000n);
});

test("recourse claims need an allowed reason, amount, evidence and explanation", () => {
  assert.equal(parseRecourseClaim({ reason: "service_not_delivered", amount: 50000, evidenceRef: "WARD-LOG-2026-1", rationale: "Patient discharged before the procedure was performed." }).amount, 50000);
  assert.throws(() => parseRecourseClaim({ reason: "late_payment", amount: 50000, evidenceRef: "WARD-LOG-2026-1", rationale: "Patient discharged before the procedure was performed." }));
  assert.throws(() => parseRecourseClaim({ reason: "inflated_bill", amount: 0, evidenceRef: "WARD-LOG-2026-1", rationale: "Patient discharged before the procedure was performed." }));
  assert.throws(() => parseRecourseClaim({ reason: "inflated_bill", amount: 10, evidenceRef: "x", rationale: "short" }));
});
