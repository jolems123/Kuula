import { localQuote } from "./pricing.js";
import { evaluateUnderwriting, type UnderwritingInput, type UnderwritingResult } from "./underwriting.js";

const MIN_AMOUNT = 50_000;
const STEP = 50_000;
/** The terms the application form offers. */
const TERMS = [30, 60, 90] as const;
const ugx = (value: number) => `UGX ${value.toLocaleString("en-US")}`;

type Applicant = Omit<UnderwritingInput, "requestedAmount" | "totalRepayment" | "termDays">;

function eligible(applicant: Applicant, amount: number, termDays: number): boolean {
  const quote = localQuote(amount, termDays);
  return evaluateUnderwriting({ ...applicant, requestedAmount: quote.principal, totalRepayment: quote.total, termDays: quote.termDays }).approved;
}

function largestEligible(applicant: Applicant, ceiling: number, termDays: number): number {
  for (let amount = Math.floor(ceiling / STEP) * STEP; amount >= MIN_AMOUNT; amount -= STEP) {
    if (eligible(applicant, amount, termDays)) return amount;
  }
  return 0;
}

/**
 * Explains a refusal with a request the same rules would accept, instead of advice the
 * customer can follow and be refused again. It applies the lending policy; it never changes it.
 */
export function explainRefusal(applicant: Applicant, requestedAmount: number, termDays: number, flags: UnderwritingResult["flags"]): string {
  if (flags.includes("phone_not_verified")) return "Verify your phone number before applying.";
  if (flags.includes("kyc_not_verified")) return "Your identity must be verified before applying.";
  if (flags.includes("income_below_minimum")) return "Your monthly business sales are below the minimum Kuula can lend against.";

  const term = TERMS.find((days) => days > termDays && eligible(applicant, requestedAmount, days));
  if (term) return `This amount needs a longer repayment term. Go back and select ${term} days, then review and submit again.`;

  const best = TERMS.map((days) => ({ days, amount: largestEligible(applicant, requestedAmount, days) }))
    // Prefer the larger amount, then the shorter term.
    .reduce((left, right) => right.amount > left.amount ? right : left);
  if (best.amount > 0) return `With the figures you entered, the most you can request now is ${ugx(best.amount)} over ${best.days} days.`;
  return "With the figures you entered, your business does not leave enough room for a loan repayment yet. Check that your monthly sales, expenses and existing debt are correct.";
}
