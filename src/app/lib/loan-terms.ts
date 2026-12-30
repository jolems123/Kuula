import { Capacitor } from "@capacitor/core";

/**
 * Google Play and Apple (guideline 3.2.2) both refuse apps offering loans that must be
 * repaid in full in 60 days or less, so the store builds start at 61 days.
 */
export const STORE_MIN_TERM_DAYS = 61;
const STANDARD_TERM_OPTIONS = [30, 45, 60, 90, 120, 180, 365] as const;

/** Raises a product's minimum term to the store minimum inside the iOS and Android apps. */
export function minTermForPlatform(minTermDays: number, platform = Capacitor.getPlatform()): number {
  return platform === "web" ? minTermDays : Math.max(minTermDays, STORE_MIN_TERM_DAYS);
}

export function getLoanTermOptions(platform = Capacitor.getPlatform()): number[] {
  if (platform === "web") return [...STANDARD_TERM_OPTIONS];
  return [STORE_MIN_TERM_DAYS, ...STANDARD_TERM_OPTIONS.filter((days) => days > STORE_MIN_TERM_DAYS)];
}
