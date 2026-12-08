/**
 * Remembers where a signed-out visitor was going (for example a Tendlo deep
 * link to the loan application) so log in, sign-up, phone verification and
 * KYC can return them there instead of the home screen.
 *
 * Only internal screens on an explicit allowlist, with an explicit set of
 * short query parameters, are ever stored or returned. Anything else, in
 * particular absolute or protocol-relative URLs, is rejected so this can
 * never become an open redirect.
 */
const STORAGE_KEY = "kuula.postAuthRedirect";
const SAFE_VALUE = /^[A-Za-z0-9_-]{1,32}$/;

/** Screen id (without the leading slash) → query parameters it may carry. */
const ALLOWED_RETURN_SCREENS: Record<string, readonly string[]> = {
  "loan-apply": ["amount", "term", "ref"],
};

/**
 * Returns a normalised internal path such as `/loan-apply?amount=500000&term=90&ref=tendlo`,
 * or null if the value is not an allowed destination.
 */
export function sanitizeReturnPath(value: unknown): string | null {
  if (typeof value !== "string" || value.length === 0 || value.length > 512) return null;
  // Internal router paths only: no schemes, hosts, protocol-relative or backslash tricks.
  if (!value.startsWith("/") || value.startsWith("//") || /[\\\s\u0000-\u001f\u007f]/.test(value)) return null;
  const queryIndex = value.indexOf("?");
  const path = queryIndex === -1 ? value : value.slice(0, queryIndex);
  const query = queryIndex === -1 ? "" : value.slice(queryIndex + 1);
  if (path.includes("#") || query.includes("#")) return null;
  const screen = path.slice(1);
  const allowedParams = Object.prototype.hasOwnProperty.call(ALLOWED_RETURN_SCREENS, screen) ? ALLOWED_RETURN_SCREENS[screen] : null;
  if (!allowedParams) return null;
  const incoming = new URLSearchParams(query);
  const kept = new URLSearchParams();
  for (const name of allowedParams) {
    const param = incoming.get(name);
    if (param != null && SAFE_VALUE.test(param)) kept.set(name, param);
  }
  const search = kept.toString();
  return `/${screen}${search ? `?${search}` : ""}`;
}

function storage(): Storage | null {
  try { return typeof window === "undefined" ? null : window.sessionStorage; } catch { return null; }
}

/** Store the destination if it is allowed; returns whether it was stored. */
export function rememberReturnPath(value: unknown): boolean {
  const safe = sanitizeReturnPath(value);
  if (!safe) return false;
  try { storage()?.setItem(STORAGE_KEY, safe); return true; } catch { return false; }
}

export function peekReturnPath(): string | null {
  try { return sanitizeReturnPath(storage()?.getItem(STORAGE_KEY)); } catch { return null; }
}

export function clearReturnPath(): void {
  try { storage()?.removeItem(STORAGE_KEY); } catch { /* ignore */ }
}

/**
 * Read and forget the stored destination. Returns a screen id suitable for
 * `onNavigate` (no leading slash), e.g. `loan-apply?amount=500000&term=90`.
 */
export function consumeReturnScreen(): string | null {
  const safe = peekReturnPath();
  clearReturnPath();
  return safe ? safe.slice(1) : null;
}
