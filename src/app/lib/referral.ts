/**
 * Partner attribution for customers who arrive through a partner deep link,
 * for example Tendlo's `#/loan-apply?...&ref=tendlo`. Only allowlisted codes
 * are ever kept, and the code is not personal data.
 *
 * The code is kept in localStorage (not sessionStorage) because identity
 * verification can take longer than one browser session: a landlord who
 * signs up from Tendlo today may only be able to submit the application
 * after KYC approval days later.
 */
export const REFERRAL_SOURCES = ["tendlo"] as const;
export type ReferralSource = (typeof REFERRAL_SOURCES)[number];

const STORAGE_KEY = "kuula.referral";
export const REFERRAL_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export function normalizeReferral(value: unknown): ReferralSource | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim().toLowerCase();
  return (REFERRAL_SOURCES as readonly string[]).includes(normalized) ? normalized as ReferralSource : null;
}

function storage(): Storage | null {
  try { return typeof window === "undefined" ? null : window.localStorage; } catch { return null; }
}

export function rememberReferral(value: unknown, now = Date.now()): ReferralSource | null {
  const source = normalizeReferral(value);
  if (!source) return null;
  try { storage()?.setItem(STORAGE_KEY, JSON.stringify({ source, at: now })); } catch { /* storage full or blocked: attribution is best effort */ }
  return source;
}

export function getRememberedReferral(now = Date.now()): ReferralSource | null {
  try {
    const raw = storage()?.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { source?: unknown; at?: unknown };
    const source = normalizeReferral(parsed.source);
    if (!source || typeof parsed.at !== "number" || now - parsed.at > REFERRAL_TTL_MS || parsed.at > now + 60_000) {
      storage()?.removeItem(STORAGE_KEY);
      return null;
    }
    return source;
  } catch {
    return null;
  }
}

export function clearRememberedReferral(): void {
  try { storage()?.removeItem(STORAGE_KEY); } catch { /* ignore */ }
}

/** Store an allowlisted `ref` query parameter, if the search string carries one. */
export function captureReferralFromSearch(search: string, now = Date.now()): ReferralSource | null {
  const ref = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search).get("ref");
  return ref == null ? null : rememberReferral(ref, now);
}
