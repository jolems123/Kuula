/** Who pays the Mobile Money charges on a loan. The answer is frozen in the signed agreement.
 * - New loans: Kuula pays. The principal is sent in full and
 *   nothing is added to a repayment.
 * - Loans signed earlier, under the fixed 3% policy, keep those exact terms until repaid.
 * payoutFee below uses the published MarzPay tariff for funding checks only.
 */
export const PAYMENT_FEE_POLICY = "kuula-pays-provider-charges-2026-12-30";
/** Signed agreements only; never offered on a new loan. */
export const CUSTOMER_FEE_POLICY = "kuula-fixed-three-percent-2026-11-06";
const COLLECTION_BPS = 300;
const LENDER_PAID_QUOTE = "legacy-lender-paid"; // already understood by installed apps
export function collectionQuote(loanCredit: number, customerPaysFee: boolean) {
  if (!Number.isSafeInteger(loanCredit) || loanCredit <= 0) throw new RangeError("Repayment must be a positive whole UGX amount");
  const totalDebit = customerPaysFee ? loanCredit + Math.ceil(loanCredit * COLLECTION_BPS / 10000) : loanCredit;
  if (totalDebit < 500 || totalDebit > 10_000_000) throw new RangeError("Total mobile-money debit including fees must be between UGX 500 and UGX 10,000,000");
  return { policyVersion: customerPaysFee ? CUSTOMER_FEE_POLICY : LENDER_PAID_QUOTE, loanCredit, customerFee: totalDebit - loanCredit, totalDebit, collectionBps: customerPaysFee ? COLLECTION_BPS : 0 };
}
export function payoutFee(net: number): number {
  if (!Number.isSafeInteger(net) || net < 500 || net > 5_000_000) throw new RangeError("No verified payout fee for this amount");
  return net <= 50_000 ? 1000 : net <= 300_000 ? 1500 : net <= 750_000 ? 2800 : 5000;
}
export interface PaymentFeeDisclosure {
  policyVersion: string;
  principal: number;
  payoutFee: number;
  netDisbursement: number;
  collectionBps: number;
  legs: Array<{ budget: number; net: number; customerFee: number }>;
}
/** The frozen payout plan of a signed agreement, whoever pays the charges. */
export function acceptedPaymentFees(snapshot: unknown): PaymentFeeDisclosure | null {
  if (!snapshot || typeof snapshot !== "object") return null;
  const value = (snapshot as { paymentFees?: PaymentFeeDisclosure }).paymentFees;
  return value?.policyVersion === PAYMENT_FEE_POLICY || value?.policyVersion === CUSTOMER_FEE_POLICY ? value : null;
}
/** The signed fee terms only when the customer agreed to pay fees; null means Kuula pays. */
export function customerPaidFees(snapshot: unknown): PaymentFeeDisclosure | null {
  const fees = acceptedPaymentFees(snapshot);
  return fees?.policyVersion === CUSTOMER_FEE_POLICY ? fees : null;
}
