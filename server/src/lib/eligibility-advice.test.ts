import assert from "node:assert/strict";
import test from "node:test";
import { explainRefusal } from "./eligibility-advice.js";
import { localQuote } from "./pricing.js";
import { evaluateUnderwriting } from "./underwriting.js";

const applicant = {
  declaredMonthlyIncome: 2_000_000,
  declaredMonthlyExpenses: 600_000,
  existingDebtPayment: 0,
  verifiedMonthlyIncome: null,
  phoneVerified: true,
  kycVerified: true,
  evidence: { momoMonths: 0, momoTxnCount: 0, crbStatus: "clean" as const, momoVerified: false, crbVerified: false, evidenceIds: [] },
  loansRepaid: 0,
  loansTotal: 0,
};
const evaluate = (over: Partial<typeof applicant>, amount: number, days: number) => {
  const quote = localQuote(amount, days);
  return evaluateUnderwriting({ ...applicant, ...over, requestedAmount: quote.principal, totalRepayment: quote.total, termDays: quote.termDays });
};

test("the amount and term offered in a refusal are accepted by the same rules", () => {
  const refused = evaluate({}, 750_000, 30);
  assert.equal(refused.approved, false);
  const match = /is UGX ([\d,]+) over (\d+) days/.exec(explainRefusal(applicant, 750_000, 30, refused.flags));
  assert.ok(match);
  assert.equal(evaluate({}, Number(match[1].replace(/,/g, "")), Number(match[2])).approved, true);
});

test("a longer term is suggested only when it would be accepted", () => {
  const tight = { declaredMonthlyIncome: 1_200_000 }; // 60,000 a month of repayment capacity
  const refused = evaluate(tight, 100_000, 30);
  assert.equal(refused.approved, false);
  const match = /select (\d+) days/.exec(explainRefusal({ ...applicant, ...tight }, 100_000, 30, refused.flags));
  assert.ok(match);
  assert.equal(evaluate(tight, 100_000, Number(match[1])).approved, true);
});

test("a business with no repayment capacity is not sent round in circles", () => {
  const none = { declaredMonthlyIncome: 1_000_000 }; // 600,000 after the haircut, equal to expenses
  const refused = evaluate(none, 100_000, 90);
  assert.match(explainRefusal({ ...applicant, ...none }, 100_000, 90, refused.flags), /does not leave enough room/);
});

test("a request from the store apps is never answered with a term of 60 days or less", () => {
  const tight = { declaredMonthlyIncome: 1_200_000 };
  for (const [amount, days] of [[150_000, 61], [750_000, 61], [2_000_000, 90], [2_000_000, 365]] as const) {
    const refused = evaluate(tight, amount, days);
    if (refused.approved) continue;
    const text = explainRefusal({ ...applicant, ...tight }, amount, days, refused.flags);
    const match = /(\d+) days/.exec(text);
    assert.ok(match, text);
    assert.ok(Number(match[1]) > 60, text);
  }
});
