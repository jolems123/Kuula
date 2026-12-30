import Constants from "expo-constants";

const LIVE_API = "https://api.kuulapp.com";
const requested = (process.env.EXPO_PUBLIC_API_URL ?? "").replace(/\/$/, "");

/** Another server is only accepted in test builds, or when it is reached over HTTPS. */
export const API_URL = requested && (requested.startsWith("https://") || process.env.EXPO_PUBLIC_ALLOW_LOCAL_API === "1") ? requested : LIVE_API;
export const APP_VERSION = Constants.expoConfig?.version ?? "0.0.0";
export const TERMS_VERSION = "2026-08-20";
/** Google Play and Apple refuse apps whose loans must be repaid within 60 days. */
export const TERM_OPTIONS = [61, 90, 120, 180, 365];
export const MIN_AMOUNT = 50_000;
export const MAX_AMOUNT = 2_000_000;
export const SUPPORT_EMAIL = "support@kuulapp.com";
export const COMPLAINTS_EMAIL = "complaints@kuulapp.com";
export const PRIVACY_EMAIL = "privacy@kuulapp.com";
