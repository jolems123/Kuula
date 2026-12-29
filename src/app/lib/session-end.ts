/**
 * The server can end a session at any time (signed out elsewhere, PIN or role changed,
 * account deactivated). Every API client raises ApiError, so that is where it is noticed.
 */
const ENDED_MESSAGES = new Set(["Session is no longer valid", "Session has been revoked", "Invalid or expired token", "Invalid token payload"]);
const EVENT = "kuula:session-rejected";
const NOTICE_KEY = "kuula:signed-out-notice";

export function isSessionRejection(status: number, message: string): boolean {
  return status === 401 && ENDED_MESSAGES.has(message);
}

export function reportSessionRejection(): void {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(EVENT));
}

export function onSessionRejected(listener: () => void): () => void {
  window.addEventListener(EVENT, listener);
  return () => window.removeEventListener(EVENT, listener);
}

/** Tells the next sign-in page why the person is there. Read once. */
export function leaveSignedOutNotice(signInPath: "/login" | "/admin-login"): void {
  try { sessionStorage.setItem(NOTICE_KEY, signInPath); } catch { /* storage unavailable */ }
}

/** The sign-in page to use after the server ended a session, or null. */
export function signedOutNoticePath(): string | null {
  try { return sessionStorage.getItem(NOTICE_KEY); } catch { return null; }
}

export function hasSignedOutNotice(): boolean {
  return signedOutNoticePath() !== null;
}

export function clearSignedOutNotice(): void {
  try { sessionStorage.removeItem(NOTICE_KEY); } catch { /* storage unavailable */ }
}
