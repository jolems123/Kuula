import { AppError } from "../middleware/error-handler.js";
import { hashTerms } from "./tibapay-proposal.js";
import { LENDER_LEGAL_NAME } from "./tibapay-facility.js";

/**
 * Commercial terms between Kuula and a hospital: a merchant discount on each financed
 * bill and limited recourse for bills that were fraudulent, inflated, duplicated or not
 * delivered. Kuula staff propose the values under a recorded commercial approval; the
 * hospital signs them in TibaPay. Nothing here has a default value.
 */
export const TERMS_VERSION = "tibapay-hospital-terms-v1";
export const RECOURSE_REASONS = ["fraudulent_bill", "inflated_bill", "service_not_delivered", "duplicate_bill"] as const;
export type RecourseReason = typeof RECOURSE_REASONS[number];

export function hospitalTermsEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.TIBAPAY_HOSPITAL_TERMS_ENABLED === "true";
}
export function hospitalTermsRequired(env: NodeJS.ProcessEnv = process.env): boolean {
  return hospitalTermsEnabled(env) && env.TIBAPAY_HOSPITAL_TERMS_REQUIRED === "true";
}

export function parseTermsProposal(body: Record<string, unknown>) {
  const { discountBps, recourseDays, approvalRef } = body;
  if (typeof discountBps !== "number" || !Number.isInteger(discountBps) || discountBps < 0 || discountBps > 2000) throw new AppError("Discount must be a whole number of basis points between 0 and 2000 (20%)", 400);
  if (typeof recourseDays !== "number" || !Number.isInteger(recourseDays) || recourseDays < 1 || recourseDays > 180) throw new AppError("Recourse window must be between 1 and 180 days", 400);
  if (typeof approvalRef !== "string" || !/^[A-Za-z0-9._:/-]{6,120}$/.test(approvalRef)) throw new AppError("Record the commercial approval reference for these terms", 400);
  return { discountBps, recourseDays, approvalRef };
}

export function buildHospitalTerms(input: { hospitalRef: string; version: number; discountBps: number; recourseDays: number; approvalRef: string }) {
  return {
    version: TERMS_VERSION,
    termsVersion: input.version,
    lender: LENDER_LEGAL_NAME,
    hospitalRef: input.hospitalRef,
    approvalRef: input.approvalRef,
    discountBps: input.discountBps,
    recourseDays: input.recourseDays,
    recourseReasons: [...RECOURSE_REASONS],
    clauses: {
      settlement: `For each patient bill Kuula finances, Kuula pays the bill amount less a ${(input.discountBps / 100).toFixed(2)}% discount to the hospital's verified Mobile Money account. That payment settles the patient's bill with the hospital in full; the hospital will not charge the patient the discount or any balance of the financed bill.`,
      patientPricing: "The discount is a cost to the hospital only. It is never added to the patient's loan.",
      recourse: `Within ${input.recourseDays} days after Kuula pays a bill, Kuula may claim back up to the amount the hospital received if the bill was fraudulent, inflated, a duplicate, or the service was not delivered. Kuula must state the reason and evidence.`,
      response: "The hospital may accept or dispute each claim in TibaPay. A disputed claim is decided by a Kuula officer other than the one who opened it, and the hospital keeps all legal remedies.",
      recovery: "Accepted or upheld claims are deducted from the hospital's next Kuula payouts. Kuula shows every deduction on the hospital's settlement record.",
      noCreditRisk: "The hospital does not bear the patient's credit risk. Recourse applies only to the bill itself.",
      change: "New terms apply only to bills Kuula finances after the hospital signs them.",
    },
  };
}

export function termsHash(terms: unknown): string { return hashTerms(terms); }

/** Discount on one financed bill, rounded down so the hospital is never charged more than agreed. */
export function discountFor(principal: number, discountBps: number): number {
  if (!Number.isSafeInteger(principal) || principal <= 0 || !Number.isInteger(discountBps) || discountBps < 0 || discountBps > 2000) throw new AppError("Invalid discount inputs", 500);
  return Math.floor((principal * discountBps) / 10_000);
}

/**
 * Netting: open recourse is recovered from the next payout to the same hospital, but the
 * payout must still send at least the provider minimum so the payout itself can settle.
 * Claims are recovered oldest first.
 */
export function allocateRecourse(claims: Array<{ id: string; outstanding: number }>, cashBeforeOffset: number, minimumCash: number) {
  const room = Math.max(0, cashBeforeOffset - minimumCash);
  let remaining = room;
  const allocations: Array<{ claimId: string; amount: number }> = [];
  for (const claim of claims) {
    if (remaining <= 0) break;
    const amount = Math.min(claim.outstanding, remaining);
    if (amount > 0) { allocations.push({ claimId: claim.id, amount }); remaining -= amount; }
  }
  return { allocations, offset: room - remaining };
}

export function parseRecourseClaim(body: Record<string, unknown>) {
  const { reason, amount, evidenceRef, rationale } = body;
  if (typeof reason !== "string" || !(RECOURSE_REASONS as readonly string[]).includes(reason)) throw new AppError("Choose a recourse reason allowed by the hospital terms", 400);
  if (typeof amount !== "number" || !Number.isSafeInteger(amount) || amount <= 0) throw new AppError("Recourse amount must be a positive whole number", 400);
  if (typeof evidenceRef !== "string" || !/^[A-Za-z0-9._:/-]{8,160}$/.test(evidenceRef)) throw new AppError("A traceable evidence reference is required", 400);
  if (typeof rationale !== "string" || rationale.trim().length < 20 || rationale.length > 2000) throw new AppError("Explain the claim (at least 20 characters)", 400);
  return { reason: reason as RecourseReason, amount, evidenceRef, rationale: rationale.trim() };
}
