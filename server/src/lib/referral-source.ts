import { AppError } from "../middleware/error-handler.js";

/**
 * Partners allowed to refer customers and loan applications to Kuula.
 * Only these exact codes are stored; anything else is never persisted.
 */
export const REFERRAL_SOURCES = ["tendlo"] as const;
export type ReferralSource = (typeof REFERRAL_SOURCES)[number];

function isReferralSource(value: string): value is ReferralSource {
  return (REFERRAL_SOURCES as readonly string[]).includes(value);
}

/** Lenient: returns the allowlisted code or null. Used where attribution must never block the request (sign-up). */
export function normalizeReferralSource(value: unknown): ReferralSource | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim().toLowerCase();
  return isReferralSource(normalized) ? normalized : null;
}

/** Strict: absent or empty means no referral; any other value must be an allowlisted code. */
export function parseReferralSource(value: unknown): ReferralSource | null {
  if (value == null) return null;
  if (typeof value !== "string") throw new AppError("Referral source must be text", 400);
  const normalized = value.trim().toLowerCase();
  if (normalized === "") return null;
  if (!isReferralSource(normalized)) throw new AppError("Unknown referral source", 400);
  return normalized;
}
