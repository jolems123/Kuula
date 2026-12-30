import { ugx } from "../i18n";
import type { Loan, PaymentFees } from "../types";

export const AGREEMENT_VERSION = "kuula-agreement-2026-12-30";
export interface AgreementFacts { ready: boolean; charges: Array<{ label: string; amount: number }> | null; fees: PaymentFees | null }

/** The same wording, clause by clause, as the current version on the Kuula website. */
export function agreementClauses(loan: Loan, borrower: string, facts: AgreementFacts): Array<{ title: string; body: string }> {
  const { fees } = facts;
  const principal = loan.amount;
  const total = loan.total ?? 0;
  const interest = loan.interest ?? Math.max(0, total - principal);
  const serviceFee = loan.serviceFee ?? 0;
  const aprPercent = loan.apr != null ? Number((loan.apr * 100).toFixed(1)) : null;
  const isPartnerFacility = !!loan.partnerFinancingRequestId;
  const payee = payeeOf(loan);
  return [
  { title: "1. Parties", body: `This agreement is between Kuula Microfinance Limited (the lender) and ${borrower} (the borrower).` },
  { title: "2. Principal", body: `Principal: ${ugx(principal)}. Settlement is requested only after this agreement is accepted and all eligibility checks still pass.` },
  { title: "3. Pricing", body: `${aprPercent != null ? `${aprPercent}% nominal annual interest rate` : "The disclosed annual percentage rate"}, using simple interest. Interest shown for this offer: ${ugx(interest)}.` },
  { title: "4. Additional charges", body: `Approved charges: ${facts.charges ? (facts.charges.length ? facts.charges.map(item => `${item.label}: ${ugx(item.amount)}`).join("; ") : "None") : "Pending verification"}. Total additional charges: ${ugx(serviceFee)}.` },
  { title: "5. Total Repayment", body: `Total repayment for this offer: ${ugx(total)} over ${loan.termDays ?? "the disclosed"} days.` },
  {
    title: "6. Disbursement / Settlement",
    body: isPartnerFacility
      ? `This is restricted-purpose credit. Kuula will settle the approved principal directly to ${payee} using the independently verified partner destination linked to invoice/order ${loan.invoiceReference || "recorded on the application"}. Money is not released as unrestricted cash to the borrower. Kuula may split the approved principal into sequential provider-safe transfers. The loan becomes active only after the full approved principal is provider-confirmed settled to the verified payee.`
      : `Disbursement is requested through ${loan.channel ?? "the selected mobile-money channel"}. Kuula may split a large approved principal into sequential provider-safe transfers. The loan becomes active only after the disclosed net payout is provider-confirmed settled.`,
  },
  { title: "Payment charges", body: !facts.ready ? "Verifying payment costs" : fees ? `Approved principal: ${ugx(principal)}. A fixed Kuula disbursement fee of 3% (${ugx(fees.payoutFee)}) is deducted from principal. You receive ${ugx(fees.netDisbursement)}. You still owe the agreed principal and contractual repayment. Each loan repayment has a fixed 3% Kuula payment fee added on top, rounded up to whole UGX. For a loan payment of ${ugx(total)}, the fee is ${ugx(Math.ceil(total * fees.collectionBps / 10000))} and the total phone debit is ${ugx(total + Math.ceil(total * fees.collectionBps / 10000))}. Including these fees for one full repayment, the annualised simple total-cost rate on cash received is ${(((total + Math.ceil(total * fees.collectionBps / 10000) - fees.netDisbursement) / fees.netDisbursement) * 365 / (loan.termDays || 1) * 100).toFixed(2)}%. Paying in parts can change rounding. These are fixed customer fees; MarzPay's actual charges to Kuula are separate and may differ. Only the loan payment, excluding the 3% fee, reduces your loan balance.` : "Kuula pays the Mobile Money provider's charges for sending this loan and collecting your repayments. Nothing is deducted from the principal for them, and no payment fee is added to your repayments. Your own network may still charge you for other services, such as withdrawing cash." },
  { title: "7. Repayment and due date", body: `The total contractual repayment is ${ugx(total)} for a term of ${loan.termDays ?? "the agreed"} days. Kuula must provide the actual due date and any installment schedule in the confirmed loan record following settlement. Only provider-confirmed payments reduce the balance; partial payments may be made up to the outstanding amount. Request a copy of your current schedule from Kuula before making a repayment.` },
  { title: "8. Late payment and lawful recovery", body: "If repayment is overdue, Kuula may send payment reminders, request repayment and pursue recovery only through procedures permitted under Ugandan law. Any additional default charge must have been lawfully disclosed and agreed; this agreement does not authorize undisclosed charges, compounding of penalties, harassment, threats or unlawful seizure of property." },
  { title: "9. Early repayment", body: "You may request early settlement. Kuula must provide an itemized outstanding balance and apply any legally required reduction or adjustment. No undisclosed early-settlement fee is created by this clause." },
  { title: "10. Guarantees and security", body: "A guarantee or security applies only where separately documented, verified and validly accepted. No guarantee or collateral is created merely by accepting this loan agreement. Kuula must provide the relevant separate instrument when applicable." },
  { title: "11. Complaints and disputes", body: "For a billing or loan-servicing dispute, contact Kuula through its in-app Support channel and retain the agreement number. Kuula will review the issue and explain available escalation mechanisms. Nothing in this agreement removes any statutory consumer rights or lawful access to competent Ugandan authorities or courts." },
  { title: "12. Data & Credit", body: "Kuula may use verified identity, repayment and permitted credit evidence for underwriting, servicing, fraud prevention and lawful reporting according to the applicable privacy notice and agreements." },
  ];
}
export const payeeOf = (loan: Loan) => loan.payeeName || loan.partnerLocationName || loan.partnerName || "the verified partner";
