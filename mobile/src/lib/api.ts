import { API_URL } from "../config";
import type {
  AgreementReceipt, ChatMessage, Compliance, Disbursement, KycStatus, Loan, LoanForm, LoanSubmission, NetworkOverview, Notice,
  PaymentFees, PaymentQuote, PhotoType, Preferences, Repayment, SessionPayload, Txn, User,
} from "../types";
import { secureDelete, secureGet, secureSet } from "./secure";

export class ApiError extends Error {
  constructor(message: string, readonly status: number) { super(message); this.name = "ApiError"; }
}
export const messageOf = (error: unknown, fallback: string) => (error instanceof Error && error.message ? error.message : fallback);

// ── Session: a 15-minute access token and a single-use refresh token ────────
interface Tokens { access: string; refresh: string; expiresAt: number }
export const SESSION_KEY = "kuula.session";
/** The only 401s that mean "this session is over", as opposed to a wrong PIN. */
const ENDED = new Set(["Session is no longer valid", "Session has been revoked", "Invalid or expired token", "Invalid token payload"]);
let tokens: Tokens | null = null;
let refreshing: Promise<string> | null = null;
let onEnded: () => void = () => undefined;

export function onSessionEnded(listener: () => void): void { onEnded = listener; }
export async function loadSession(): Promise<boolean> { tokens = await secureGet<Tokens>(SESSION_KEY); return tokens !== null; }
export async function saveSession(session: { token: string; refreshToken: string; accessExpiresInSeconds?: number }): Promise<void> {
  tokens = { access: session.token, refresh: session.refreshToken, expiresAt: Date.now() + (session.accessExpiresInSeconds ?? 900) * 1000 };
  await secureSet(SESSION_KEY, tokens);
}
export async function clearSession(): Promise<void> { tokens = null; await secureDelete(SESSION_KEY); }

function refresh(): Promise<string> {
  // Refresh tokens work once, so requests that overlap must share one renewal.
  refreshing ??= (async () => {
    const used = tokens;
    if (!used) throw new ApiError("Session is no longer valid", 401);
    try {
      const next = await send<{ token: string; refreshToken: string; accessExpiresInSeconds: number }>("/api/auth/refresh", { method: "POST", body: { refreshToken: used.refresh } });
      if (tokens === used) await saveSession(next);
      return next.token;
    } catch (error) {
      // Being offline is not being signed out; only the server's own refusal ends the session.
      if (error instanceof ApiError && error.status === 401 && tokens === used) { await clearSession(); onEnded(); }
      throw error;
    }
  })().finally(() => { refreshing = null; });
  return refreshing;
}

interface Options { method?: string; body?: unknown; timeout?: number }
async function fetchWithTimeout(url: string, init: RequestInit, timeout: number): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try { return await fetch(url, { ...init, signal: controller.signal }); }
  catch { throw new ApiError(controller.signal.aborted ? "Request timed out. Check your connection." : "Could not reach Kuula servers. Try again.", 0); }
  finally { clearTimeout(timer); }
}
async function send<T>(path: string, { method = "GET", body, timeout = 15_000 }: Options = {}, token?: string): Promise<T> {
  const response = await fetchWithTimeout(API_URL + path, {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }, timeout);
  const data = await response.json().catch(() => ({})) as T & { error?: string };
  if (!response.ok) throw new ApiError(data.error ?? `Request failed (${response.status})`, response.status);
  return data;
}
async function withSession<T>(run: (token: string) => Promise<T>): Promise<T> {
  if (!tokens) throw new ApiError("Session is no longer valid", 401);
  const token = tokens.expiresAt <= Date.now() + 30_000 ? await refresh() : tokens.access;
  try { return await run(token); }
  catch (error) {
    // A refused token means nothing was processed, so repeating the request once is safe.
    if (error instanceof ApiError && error.status === 401 && ENDED.has(error.message)) return run(await refresh());
    throw error;
  }
}
const call = <T,>(path: string, options?: Options) => withSession((token) => send<T>(path, options, token));
const post = <T,>(path: string, body?: unknown, timeout?: number) => call<T>(path, { method: "POST", body, timeout });
const id = encodeURIComponent;

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("Could not read this image"));
    reader.readAsDataURL(blob);
  });
}
/** Private photos arrive either as image bytes or as a short-lived link to them. */
const image = (path: string) => withSession(async (token) => {
  let response = await fetchWithTimeout(API_URL + path, { headers: { Authorization: `Bearer ${token}` } }, 60_000);
  if (response.ok && !(response.headers.get("content-type") ?? "").startsWith("image/")) {
    const { url } = await response.json() as { url?: string };
    if (!url) throw new ApiError("Photo is unavailable", 404);
    response = await fetchWithTimeout(url, {}, 60_000);
  }
  if (!response.ok) {
    const data = await response.json().catch(() => ({})) as { error?: string };
    throw new ApiError(data.error ?? "Photo is unavailable", response.status);
  }
  return blobToDataUrl(await response.blob());
});

export const api = {
  // Signing in and out
  login: (phone: string, pin: string) => send<SessionPayload>("/api/auth/login", { method: "POST", body: { phone, pin } }),
  signUp: (body: { name: string; phone: string; pin: string; nationalId: string; acceptedTerms: true; termsVersion: string }) => send<{ ok: boolean }>("/api/auth/signup", { method: "POST", body }),
  verifyPhone: (phone: string, code: string) => send<SessionPayload>("/api/auth/verify-phone", { method: "POST", body: { phone, code } }),
  resendOtp: (phone: string) => send<{ ok: boolean }>("/api/auth/resend-otp", { method: "POST", body: { phone } }),
  requestPinReset: (identifier: string) => send<{ message: string }>("/api/auth/reset-password", { method: "POST", body: { identifier } }),
  confirmPinReset: (identifier: string, code: string, newPin: string) => send<{ message: string }>("/api/auth/reset-password/confirm", { method: "POST", body: { identifier, code, newPin } }),
  /** Ends the session on the server without waiting for it, so signing out always works. */
  signOut: () => { const token = tokens?.access; if (token) void send("/api/auth/signout", { method: "POST" }, token).catch(() => undefined); },
  signOutAll: () => post<{ ok: boolean }>("/api/auth/signout-all"),
  setPin: (current: string, newPin: string) => post<{ ok: boolean }>("/api/auth/credentials", { current, newPin }),
  // Account
  me: () => call<SessionPayload>("/api/auth/me"),
  updateProfile: (body: { fullName: string; dateOfBirth: string; district: string; occupation: string; physicalAddress: string }) => call<{ user: User }>("/api/auth/me", { method: "PATCH", body }),
  deleteAccount: () => post<{ ok: boolean }>("/api/users/me/delete"),
  profilePhoto: () => image("/api/profile/me/photo").catch((error) => { if (error instanceof ApiError && error.status === 404) return null; throw error; }),
  saveProfilePhoto: (photo: string) => call("/api/profile/me/photo", { method: "PUT", body: { photo }, timeout: 90_000 }),
  deleteProfilePhoto: () => call("/api/profile/me/photo", { method: "DELETE" }),
  kycStatus: () => call<{ kyc: KycStatus }>("/api/kyc/status").then((r) => r.kyc),
  submitKyc: (body: { nationalId: string; fullName: string; dob: string; frontImage: string; backImage: string; portraitImage: string; photoConsent: true }) => post<{ kyc: { status: string } }>("/api/kyc/submit-documents", body, 90_000),
  overview: () => call<NetworkOverview>("/api/network/overview?market=UG"),
  compliance: () => send<Compliance>("/api/compliance"),
  // Applying
  loans: () => call<{ applications: Loan[] }>("/api/loans/applications").then((r) => r.applications),
  draft: () => call<{ draft: { data: LoanForm } | null; photos: Array<{ id: string; type: PhotoType; position: number }> }>("/api/loans/application-draft"),
  saveDraft: (draft: LoanForm) => call("/api/loans/application-draft", { method: "PUT", body: { draft } }),
  deleteDraft: () => call("/api/loans/application-draft", { method: "DELETE" }),
  draftPhoto: (photoId: string) => image(`/api/loans/application-draft/photos/${id(photoId)}`),
  saveDraftPhoto: (type: PhotoType, position: number, dataUrl: string) => post("/api/loans/application-draft/photos", { type, position, dataUrl, photoConsent: true }, 120_000),
  deleteDraftPhoto: (type: PhotoType, position: number) => call(`/api/loans/application-draft/photos/${type}/${position}`, { method: "DELETE" }),
  submitLoan: (body: LoanSubmission) => post<{ application: Loan }>("/api/loans/applications", body, 30_000).then((r) => r.application),
  loanPhotos: (loanId: string) => call<{ photos: Array<{ id: string; type: string }> }>(`/api/loans/applications/${id(loanId)}/business-photos`).then((r) => r.photos),
  uploadLoanPhotos: (loanId: string, photos: Record<string, string | string[]>) => post(`/api/loans/applications/${id(loanId)}/business-photos`, { photoConsent: true, photos }, 120_000),
  guarantorRequirement: (loanId: string) => call<{ requirement: { status: string } }>(`/api/loans/applications/${id(loanId)}/guarantor-requirement`).then((r) => r.requirement.status),
  nominateGuarantor: (loanId: string, body: { fullName: string; phone: string; relationship: string; permissionToContact: true }) => post<{ deliveryAccepted: boolean }>(`/api/loans/applications/${id(loanId)}/guarantor-invitation`, body),
  loanMessages: (loanId: string) => call<{ messages: Array<{ id: string; sender_id: string; content: string; created_at: string }> }>(`/api/customer/applications/${id(loanId)}/messages`).then((r) => r.messages),
  postLoanMessage: (loanId: string, content: string) => post(`/api/customer/applications/${id(loanId)}/messages`, { content }),
  // Offer, agreement and payout
  offerCharges: (loanId: string) => call<{ charges: Array<{ label: string; amount: number }> }>(`/api/loans/${id(loanId)}/offer-charges`).then((r) => r.charges),
  paymentFees: (loanId: string) => call<{ paymentFees: PaymentFees | null }>(`/api/loans/${id(loanId)}/payment-fees`).then((r) => r.paymentFees),
  agreementReceipt: (loanId: string) => call<AgreementReceipt>(`/api/loans/${id(loanId)}/agreement/receipt`),
  acceptAgreement: (loanId: string, clientContext: Record<string, unknown>) => post<{ acceptedAt: string }>(`/api/loans/${id(loanId)}/agreement/accept`, { clientContext }),
  requestPayout: (loan: Loan) => (loan.partnerFinancingRequestId
    ? post(`/api/network/partner-financing/${id(loan.partnerFinancingRequestId)}/accept`, undefined, 30_000)
    : post(`/api/loans/${id(loan.id)}/accept`, undefined, 30_000)),
  disbursement: (loanId: string) => call<{ disbursement: Disbursement | null }>(`/api/loans/${id(loanId)}/disbursement`).then((r) => r.disbursement),
  // Repaying
  repayment: () => call<{ repayment: Repayment | null }>("/api/loans/repayment").then((r) => r.repayment),
  quoteRepayment: (amount: number) => post<PaymentQuote>("/api/loans/repayment/payment-quote", { amount }),
  repay: (amount: number, quote: PaymentQuote) => post<{ isPending?: boolean; amount?: number; reference?: string; uuid?: string; message?: string }>("/api/loans/repayment/pay", { amount, feeConsent: { policyVersion: quote.policyVersion, totalDebit: quote.totalDebit } }, 30_000),
  transactions: () => call<{ transactions: Array<Record<string, unknown>> }>("/api/transactions").then((r) => r.transactions.map((t): Txn => ({
    ...t, id: String(t.id), type: String(t.type ?? ""), amount: Number(t.amount ?? 0), status: String(t.status ?? "pending"),
    reference: String(t.reference ?? t.loanId ?? ""), createdAt: String(t.createdAt ?? ""),
  }))),
  // Messages and notifications
  chat: () => call<{ messages: ChatMessage[] }>("/api/messages").then((r) => r.messages),
  sendChat: (content: string) => post("/api/messages", { content }),
  notices: () => call<{ notifications: Notice[] }>("/api/notifications").then((r) => r.notifications),
  markRead: (noticeId: string) => post(`/api/notifications/${id(noticeId)}/read`),
  markAllRead: () => post("/api/notifications/read-all"),
  preferences: () => call<{ preferences: Preferences }>("/api/notifications/preferences").then((r) => r.preferences),
  savePreferences: (body: Partial<Preferences>) => call<{ preferences: Preferences }>("/api/notifications/preferences", { method: "PUT", body }).then((r) => r.preferences),
  registerDevice: (token: string, platform: string) => call("/api/notifications/devices", { method: "PUT", body: { token, platform } }),
};
