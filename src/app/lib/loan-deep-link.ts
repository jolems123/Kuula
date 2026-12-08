/**
 * Parses the loan amount and term a partner (currently Tendlo) suggests in
 * the hash query of `#/loan-apply?amount=<UGX>&term=<days>&ref=tendlo`.
 * Values are clamped to the screen's own limits; anything malformed is ignored.
 */
import { normalizeReferral, type ReferralSource } from "./referral";

export interface LoanDeepLinkLimits {
  minAmount: number;
  maxAmount: number;
  terms: readonly number[];
}

export interface LoanDeepLink {
  amount: number | null;
  termDays: number | null;
  referral: ReferralSource | null;
}

const WHOLE_NUMBER = /^\d{1,12}$/;

/** The query part of a HashRouter URL such as `#/loan-apply?amount=1`. */
export function hashSearch(hash: string): string {
  const index = hash.indexOf("?");
  return index === -1 ? "" : hash.slice(index + 1);
}

export function parseSuggestedAmount(value: string | null, limits: Pick<LoanDeepLinkLimits, "minAmount" | "maxAmount">): number | null {
  if (value == null) return null;
  const trimmed = value.trim();
  if (!WHOLE_NUMBER.test(trimmed)) return null;
  const amount = Number(trimmed);
  if (!Number.isSafeInteger(amount) || amount <= 0) return null;
  return Math.min(Math.max(amount, limits.minAmount), limits.maxAmount);
}

/** Snap to the nearest allowed term; ties go to the shorter term. */
export function parseSuggestedTerm(value: string | null, terms: readonly number[]): number | null {
  if (value == null || terms.length === 0) return null;
  const trimmed = value.trim();
  if (!WHOLE_NUMBER.test(trimmed)) return null;
  const days = Number(trimmed);
  if (!Number.isSafeInteger(days) || days <= 0) return null;
  let best = terms[0];
  for (const option of terms) {
    const distance = Math.abs(option - days);
    const bestDistance = Math.abs(best - days);
    if (distance < bestDistance || (distance === bestDistance && option < best)) best = option;
  }
  return best;
}

export function parseLoanDeepLink(search: string, limits: LoanDeepLinkLimits): LoanDeepLink {
  const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  return {
    amount: parseSuggestedAmount(params.get("amount"), limits),
    termDays: parseSuggestedTerm(params.get("term"), limits.terms),
    referral: normalizeReferral(params.get("ref")),
  };
}
