import test from "node:test";
import assert from "node:assert/strict";
import { acceptedPaymentFees, collectionQuote, customerPaidFees, payoutFee, CUSTOMER_FEE_POLICY, PAYMENT_FEE_POLICY } from "./payment-fees.js";
import { linesFor } from "./ledger.js";

test("a loan signed under the 3% policy still adds exactly 3% to a repayment", () => {
  assert.deepEqual([collectionQuote(50000, true).totalDebit, collectionQuote(50000, true).customerFee], [51500, 1500]);
  for (const credit of [486, 500, 1000, 10000, 50000, 20000, 9700000]) {
    const quote = collectionQuote(credit, true);
    assert.equal(quote.customerFee, Math.ceil(credit * 3 / 100));
    assert.equal(quote.totalDebit - quote.customerFee, credit);
  }
  for (const invalid of [0, -1, NaN, Infinity, 1.5, 10_000_000]) assert.throws(() => collectionQuote(invalid, true));
});
test("when Kuula pays, the phone is charged exactly the loan payment", () => {
  for (const credit of [500, 10000, 10_000_000]) {
    const quote = collectionQuote(credit, false);
    assert.deepEqual([quote.totalDebit, quote.customerFee, quote.collectionBps], [credit, 0, 0]);
  }
});
test("provider funding uses the published flat tariff", () => {
  for (const [amount, fee] of [[500,1000], [50000,1000], [50001,1500], [300000,1500], [300001,2800], [750000,2800], [750001,5000], [5000000,5000]]) assert.equal(payoutFee(amount), fee);
  assert.throws(() => payoutFee(5000001));
});
test("each signed agreement keeps the fee terms it was signed with", () => {
  const signed = (policyVersion: string) => ({ paymentFees: { policyVersion, principal: 50000 } });
  assert.equal(customerPaidFees(signed(CUSTOMER_FEE_POLICY))?.principal, 50000, "a 3% agreement stays at 3%");
  assert.equal(customerPaidFees(signed(PAYMENT_FEE_POLICY)), null, "a new agreement has no customer fee");
  assert.equal(acceptedPaymentFees(signed(PAYMENT_FEE_POLICY))?.principal, 50000, "a new agreement still freezes its payout plan");
  for (const snapshot of [null, { principal: 50000 }, signed("unknown")]) assert.equal(acceptedPaymentFees(snapshot), null);
});
function assertBalanced(lines: ReturnType<typeof linesFor>) {
  const sum = (direction: string) => lines.filter(line => line.direction === direction).reduce((n,line) => n + line.amount, 0n);
  assert.equal(sum("debit"), sum("credit"));
}
test("fixed disbursement fee is income separate from actual provider expense", () => {
  for (const actual of [0n, 1000n, 1500n, 2000n]) {
    const lines = linesFor({ type: "loan_disbursement_leg", amount: 48500n, customerFee: 1500n, providerFee: actual });
    assertBalanced(lines);
    assert.equal(lines.find(line => line.accountCode === "LOAN_PRINCIPAL_RECEIVABLE")?.amount, 50000n);
    assert.equal(lines.find(line => line.accountCode === "MOBILE_MONEY_CLEARING")?.amount, 48500n + actual);
    assert.equal(lines.find(line => line.accountCode === "PAYMENT_FEE_INCOME")?.amount, 1500n);
    assert.equal(lines.some(line => line.accountCode === "UNAPPLIED_CUSTOMER_FUNDS"), false);
  }
});
test("a collection credits only the requested loan payment regardless of provider cost", () => {
  for (const actual of [290n,300n,309n,350n]) {
    const lines = linesFor({ type: "loan_payment", amount: 10300n, customerFee: 300n, providerFee: actual,
      allocation: { interest: 1000n, principal: 9000n, unapplied: 0n } });
    assertBalanced(lines);
    assert.equal(lines.find(line => line.accountCode === "LOAN_PRINCIPAL_RECEIVABLE")?.amount, 9000n);
    assert.equal(lines.find(line => line.accountCode === "PAYMENT_FEE_INCOME")?.amount, 300n);
  }
});
test("provider charges on a Kuula-paid loan are Kuula's expense, not the borrower's", () => {
  const payout = linesFor({ type: "loan_disbursement_leg", amount: 50000n, customerFee: 0n, providerFee: 1000n });
  const repayment = linesFor({ type: "loan_payment", amount: 10000n, customerFee: 0n, providerFee: 300n, allocation: { interest: 1000n, principal: 9000n, unapplied: 0n } });
  for (const lines of [payout, repayment]) {
    assertBalanced(lines);
    assert.equal(lines.some(line => line.accountCode === "PAYMENT_FEE_INCOME"), false);
  }
  assert.equal(payout.find(line => line.accountCode === "LOAN_PRINCIPAL_RECEIVABLE")?.amount, 50000n);
  assert.equal(repayment.find(line => line.accountCode === "PROVIDER_FEE_EXPENSE")?.amount, 300n);
});
