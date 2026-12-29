/** Kuula Node/Express API client. PostgreSQL is the only production datastore. */
import { env } from "../config/env";
import type { Message, UserProfile } from "../context/AppContext";
import {
  ApiError,
  type SessionPayload,
  type LoanApplication,
  type LoanQuote,
  type CreditScore,
  type Compliance,
  type NetworkOverview,
  type CreditProduct,
  type KuulaPartner,
  type CreditPass,
  type GrowthLine,
  type KuulaMarket,
  type PartnerFinancingRequestInput,
  type StaffMember,
} from "./types";
import type { AdminStats, InvestorReport, CustomerRow, AppNotification } from "./types-compat";

export interface PaymentQuote { policyVersion: string; loanCredit: number; customerFee: number; totalDebit: number; collectionBps: number; }
export interface PaymentFeeDisclosure { policyVersion: string; principal: number; payoutFee: number; netDisbursement: number; collectionBps: number; legs: Array<{ budget: number; net: number; customerFee: number }>; }
export { ApiError };
export type {
  SessionPayload,
  LoanApplication,
  LoanQuote,
  CreditScore,
  Compliance,
  NetworkOverview,
  CreditProduct,
  KuulaPartner,
  CreditPass,
  GrowthLine,
  KuulaMarket,
  PartnerFinancingRequestInput,
};

// Large images may require longer on mobile networks.
const KYC_UPLOAD_TIMEOUT_MS = 90_000;
type RefreshPayload = { token: string; refreshToken: string; accessExpiresInSeconds: number };
const pendingRefreshes = new Map<string, Promise<RefreshPayload>>();

// Session bootstrap and scheduled refresh can overlap, including in React
// StrictMode. Share one rotation so single-use refresh tokens are not replayed.
function refreshSession(refreshToken: string): Promise<RefreshPayload> {
  const pending = pendingRefreshes.get(refreshToken);
  if (pending) return pending;
  const operation = request<RefreshPayload>("/api/auth/refresh", { method: "POST", body: JSON.stringify({ refreshToken }) })
    .finally(() => pendingRefreshes.delete(refreshToken));
  pendingRefreshes.set(refreshToken, operation);
  return operation;
}

let apiBaseUrl = env.API_BASE_URL;
let apiTimeoutMs = env.API_TIMEOUT_MS;

/** Pact-only hook so contract tests exercise this real consumer client. */
export function configureApiClientForContractTest(baseUrl: string, timeoutMs = 5_000): void {
  if (import.meta.env.PROD) throw new Error("Contract-test API overrides are disabled in production builds");
  apiBaseUrl = baseUrl.replace(/\/$/, "");
  apiTimeoutMs = timeoutMs;
}

async function request<T>(path: string, init?: RequestInit, timeoutMs = apiTimeoutMs): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(apiBaseUrl + path, {
      ...init,
      headers: { "Content-Type": "application/json", ...init?.headers },
      signal: controller.signal,
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new ApiError(body.error ?? `Request failed (${res.status})`, res.status);
    return body as T;
  } catch (e) {
    if (e instanceof ApiError) throw e;
    if (e instanceof DOMException && e.name === "AbortError") throw new ApiError("Request timed out. Check your connection.", 0);
    const isLocalApi = /^https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/.test(apiBaseUrl);
    throw new ApiError(import.meta.env.DEV && isLocalApi
      ? "The local Kuula API is not reachable. Run the local launcher described in LOCAL_DEVELOPMENT.md."
      : "Could not reach Kuula servers. Try again.", 0);
  } finally { clearTimeout(timer); }
}

const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
const query = (values: Record<string, string | undefined>) => {
  const params = new URLSearchParams();
  Object.entries(values).forEach(([key, value]) => { if (value) params.set(key, value); });
  const value = params.toString();
  return value ? `?${value}` : "";
};

const nodeApi = {
  requireGuarantor: (token:string, applicationId:string, reason:string) => request<{requirement:{status:string}}>(`/api/loans/applications/${encodeURIComponent(applicationId)}/guarantor-requirement`,{method:"POST",headers:auth(token),body:JSON.stringify({status:"required",reason})}),
  waiveGuarantor: (token:string, applicationId:string, reason:string) => request<{requirement:{status:string}}>(`/api/loans/applications/${encodeURIComponent(applicationId)}/guarantor-waiver`,{method:"POST",headers:auth(token),body:JSON.stringify({reason})}),
  verifyGuarantor: (token:string, applicationId:string, notes:string) => request<{requirement:{status:string}}>(`/api/loans/applications/${encodeURIComponent(applicationId)}/guarantor-verification`,{method:"POST",headers:auth(token),body:JSON.stringify({notes})}),
  guarantorTerms: (token: string, inviteToken: string) =>
    request<{terms:{borrower:string;principal:number;totalLiability:number;termDays:number;offerExpiresAt:string;identityName:string;disclosure:string;requirementStatus:string}}>(
      "/api/loans/guarantor-invitations/terms", {method:"POST",headers:auth(token),body:JSON.stringify({token:inviteToken})}),
  requestGuarantorSignatureCode:(token:string,inviteToken:string)=>request<{ok:boolean;message:string}>("/api/loans/guarantor-invitations/sign-otp/request",{method:"POST",headers:auth(token),body:JSON.stringify({token:inviteToken})}),
  verifyGuarantorSignatureCode:(token:string,inviteToken:string,code:string)=>request<{ok:boolean;message:string}>("/api/loans/guarantor-invitations/sign-otp/verify",{method:"POST",headers:auth(token),body:JSON.stringify({token:inviteToken,code})}),
  signGuarantorUndertaking: (token:string, inviteToken:string, signedName:string) =>
    request<{ok:boolean;signatureHash:string;message:string}>("/api/loans/guarantor-invitations/sign", {
      method:"POST",headers:auth(token),body:JSON.stringify({token:inviteToken,signedName,acceptedLiability:true,independentAdviceAcknowledged:true}),
    }),
  respondToGuarantorInvitation: (token: string, response: "interested" | "decline") =>
    request<{ok:boolean;message:string}>("/api/loans/guarantor-invitations/respond", {method:"POST",body:JSON.stringify({token,response})}),
  getGuarantorRequirement: (token: string, applicationId: string) =>
    request<{ requirement: { status: string; reason?: string | null; requestedAt?: string | null } }>(`/api/loans/applications/${encodeURIComponent(applicationId)}/guarantor-requirement`, { headers: auth(token) }),
  nominateGuarantor: (token: string, applicationId: string, input: {fullName:string; phone:string; relationship:string; permissionToContact:true}) =>
    request<{ invitation: {id:string; status:string; expiresAt:string}; deliveryAccepted:boolean }>(`/api/loans/applications/${encodeURIComponent(applicationId)}/guarantor-invitation`, { method:"POST", headers: auth(token), body:JSON.stringify(input) }),
  health: () => request<{ ok: boolean; realMoneyEnabled?: boolean }>("/api/health"),
  login: (phone: string, pin: string) => request<SessionPayload>("/api/auth/login", { method: "POST", body: JSON.stringify({ phone, pin }) }),
  /** Staff sign-in is phone-first; the identifier may be a phone or (legacy) email. */
  adminLogin: (identifier: string, password: string) => request<SessionPayload & { mfaRequired?: boolean; challengeReused?: boolean }>("/api/auth/admin-login", { method: "POST", body: JSON.stringify({ identifier, password }) }),
  verifyStaffLogin: (identifier: string, code: string) => request<SessionPayload>("/api/auth/admin-login/verify", { method: "POST", body: JSON.stringify({ identifier, code }) }),
  staffSignUp: (email: string, password: string, confirmPassword: string) => request<{ ok: boolean; message: string }>("/api/auth/staff-signup", { method: "POST", body: JSON.stringify({ email, password, confirmPassword }) }),
  approveStaff: (token: string, id: string, reason: string) => request<{ ok: boolean }>(`/api/staff/${id}/approve`, { method: "POST", headers: auth(token), body: JSON.stringify({ reason }) }),
  listStaff: (token: string) => request<{ staff: StaffMember[] }>("/api/staff", { headers: auth(token) }),
  inviteStaff: (token: string, input: { fullName: string; email: string; role: string }) => request<{ ok: boolean; staff: StaffMember }>("/api/staff/invite", { method: "POST", headers: auth(token), body: JSON.stringify(input) }),
  deactivateStaff: (token: string, id: string) => request<{ ok: boolean }>(`/api/staff/${id}/deactivate`, { method: "POST", headers: auth(token) }),
  resetStaffPassword: (token: string, id: string, newPassword: string) => request<{ ok: boolean; message: string }>(`/api/staff/${id}/reset-password`, { method: "POST", headers: auth(token), body: JSON.stringify({ newPassword }) }),
  reactivateStaff: (token: string, id: string) => request<{ ok: boolean; staff: StaffMember }>(`/api/staff/${id}/reactivate`, { method: "POST", headers: auth(token) }),
  deleteStaff: (token: string, id: string) => request<{ ok: boolean }>(`/api/staff/${id}`, { method: "DELETE", headers: auth(token) }),
  updateStaff: (token: string, id: string, input: { fullName: string; email: string; role: string; reason?: string }) => request<{ staff: StaffMember; requiresApproval: boolean }>(`/api/staff/${id}`, { method: "PATCH", headers: auth(token), body: JSON.stringify(input) }),
  refresh: refreshSession,
  signUp: (input: { name: string; phone: string; pin?: string; password?: string; nationalId: string; acceptedTerms?: boolean; termsVersion?: string; referralSource?: string }) => request<{ ok: boolean; needsConfirmation?: boolean }>("/api/auth/signup", { method: "POST", body: JSON.stringify(input) }),
  setCredentials: (token: string, input: { current: string; newPin?: string; newPassword?: string }) => request<{ ok: boolean; hasPin: boolean; hasPassword: boolean }>("/api/auth/credentials", { method: "POST", headers: auth(token), body: JSON.stringify(input) }),
  signOut: (token: string) => request<{ ok: boolean }>("/api/auth/signout", { method: "POST", headers: auth(token) }),
  signOutAll: (token: string) => request<{ ok: boolean }>("/api/auth/signout-all", { method: "POST", headers: auth(token) }),
  deleteAccount: (token: string) => request<{ ok: boolean }>("/api/users/me/delete", { method: "POST", headers: auth(token) }),
  resetPassword: (email: string) => request<{ ok: boolean }>("/api/auth/reset-password", { method: "POST", body: JSON.stringify({ email }) }),
  verifyPhone: (phone: string, code: string) => request<SessionPayload>("/api/auth/verify-phone", { method: "POST", body: JSON.stringify({ phone, code }) }),
  resendOtp: (phone: string) => request<{ ok: boolean }>("/api/auth/resend-otp", { method: "POST", body: JSON.stringify({ phone }) }),
  me: (token: string) => request<SessionPayload>("/api/auth/me", { headers: auth(token) }),
  saveProfilePhoto: (token: string, photo: string) => request<{ ok: boolean; photoUpdated: boolean }>(
    "/api/profile/me/photo", { method: "PUT", headers: auth(token), body: JSON.stringify({ photo }) }, 90000),
  deleteProfilePhoto: (token: string) => request<{ ok: boolean }>(
    "/api/profile/me/photo", { method: "DELETE", headers: auth(token) }),
  async getProfilePhoto(token: string): Promise<string | null> {
    const response = await fetch(apiBaseUrl + "/api/profile/me/photo", { headers: auth(token), cache: "no-store" });
    if (response.status === 404) return null;
    if (!response.ok) throw new Error("Could not load profile photo");
    if ((response.headers.get("content-type") ?? "").startsWith("image/")) {
      const blob = await response.blob();
      return URL.createObjectURL(blob);
    }
    const payload = await response.json() as { url?: string };
    return payload.url || null;
  },
  updateProfile: (token: string, input: { fullName: string; email?: string; dateOfBirth: string; district: string; occupation: string; physicalAddress: string }) => request<{ user: UserProfile }>("/api/auth/me", { method: "PATCH", headers: auth(token), body: JSON.stringify(input) }),
  markets: () => request<{ markets: KuulaMarket[] }>("/api/network/markets"),
  networkOverview: (token: string, market = "UG") => request<NetworkOverview>(`/api/network/overview${query({ market })}`, { headers: auth(token) }),
  growthLine: (token: string, market = "UG") => request<{ growthLine: GrowthLine }>(`/api/network/growth-line${query({ market })}`, { headers: auth(token) }),
  creditPass: (token: string, market = "UG") => request<{ creditPass: CreditPass }>(`/api/network/credit-pass${query({ market })}`, { headers: auth(token) }),
  creditProducts: (token: string, market = "UG") => request<{ products: CreditProduct[] }>(`/api/network/products${query({ market })}`, { headers: auth(token) }),
  partners: (token: string, market = "UG", type?: string) => request<{ partners: KuulaPartner[] }>(`/api/network/partners${query({ market, type })}`, { headers: auth(token) }),
  partnerFinancingRequests: (token: string) => request<{ requests: Array<Record<string, unknown>> }>("/api/network/partner-financing", { headers: auth(token) }),
  submitPartnerFinancing: (token: string, input: PartnerFinancingRequestInput) => request<{ request: { id: string; status: string; amount: number; partner: string; product: string; message: string } }>("/api/network/partner-financing", { method: "POST", headers: auth(token), body: JSON.stringify(input) }),
  submitKycDocuments: (token: string, body: { nationalId: string; fullName: string; dob: string; frontImage: string; backImage: string; portraitImage: string; photoConsent: true }) =>
    request<{ ok: boolean; kyc: { submissionId: string; status: string; version: number } }>("/api/kyc/submit-documents",
      { method: "POST", headers: auth(token), body: JSON.stringify(body) }, KYC_UPLOAD_TIMEOUT_MS),
  getKycStatus: (token: string) => request<{ kyc: Record<string, unknown> }>("/api/kyc/status", { headers: auth(token) }),
  getAdminKycCustomers: (token: string) => request<{ customers: Array<{ id: string; fullName: string; phone: string | null; email: string | null; kycStatus: string; latestSubmission: { id: string; version: number; status: string; decisionReason: string | null } | null }> }>("/api/admin/kyc/customers", { headers: auth(token) }),
  getAdminKycQueue: (token: string, status = "pending") => request<{ submissions: Array<Record<string, unknown>> }>(`/api/admin/kyc/queue${query({ status })}`, { headers: auth(token) }),
  decideAdminKyc: (token: string, id: string, decision: "verified" | "rejected", reason: string) => request<{ ok: boolean; submission: Record<string, unknown> }>(`/api/admin/kyc/${id}/decision`, { method: "POST", headers: auth(token), body: JSON.stringify({ decision, reason }) }),
  getAdminKycAudit: (token: string, id: string) => request<{ events: Array<Record<string, unknown>> }>(`/api/admin/kyc/${id}/audit`, { headers: auth(token) }),
  getAdminKycPreview: (token: string, id: string, side: "front" | "back" | "portrait") =>
    request<{ url?: string; dataUrl?: string }>(`/api/admin/kyc/${encodeURIComponent(id)}/preview/${side}`, { headers: auth(token) }),
  getMessages: (token: string) => request<{ messages: Message[] }>("/api/messages", { headers: auth(token) }),
  postMessage: (token: string, content: string, receiverId?: string) => request<{ message: Message }>("/api/messages", { method: "POST", headers: auth(token), body: JSON.stringify({ content, receiverId }) }),
  getSupportTickets: (token: string, status = "all") => request<{ tickets: Array<Record<string, unknown>> }>(`/api/admin/support-tickets${query({ status })}`, { headers: auth(token) }),
  updateSupportTicket: (token: string, id: string, update: Record<string, unknown>) => request<{ ticket: Record<string, unknown> }>(`/api/admin/support-tickets/${id}`, { method: "PATCH", headers: auth(token), body: JSON.stringify(update) }),
  getCollections: (token: string) => request<{ accounts: Array<Record<string, unknown>>; activities: Array<Record<string, unknown>> }>("/api/admin/collections", { headers: auth(token) }),
  addCollectionActivity: (token: string, repaymentId: string, input: Record<string, unknown>) => request<{ activity: Record<string, unknown> }>(`/api/admin/collections/${repaymentId}/activities`, { method: "POST", headers: auth(token), body: JSON.stringify(input) }),
  getApplications: (token: string) => request<{ applications: LoanApplication[] }>("/api/loans/applications", { headers: auth(token) }),
  getCollateralAssessment: (token:string,id:string) => request<{assessment:{id:string;asset_description:string;ownership_evidence:string;estimated_value:number;verification_status:string;inspection_notes:string}|null;photos:{id:string;photo_type:string}[]}>(`/api/loans/applications/${encodeURIComponent(id)}/collateral-assessment`,{headers:auth(token)}),
  saveCollateralAssessment: (token:string,id:string,payload:{assetDescription:string;ownershipEvidence:string;inspectionNotes:string;estimatedValue:number;verificationStatus:string}) => request<{ok:boolean;assessmentId:string}>(`/api/loans/applications/${encodeURIComponent(id)}/collateral-assessment`,{method:"POST",headers:auth(token),body:JSON.stringify(payload)}),
  getBusinessPhotos: (token: string, id: string) =>
    request<{ photos: Array<{ id: string; type: string; mime: string; bytes: number; uploadedAt: string }> }>(
      "/api/loans/applications/" + encodeURIComponent(id) + "/business-photos",
      { headers: auth(token) }),
  accessBusinessPhoto: async (token: string, id: string, photoId: string): Promise<{url: string; temporary: boolean}> => {
    const response = await fetch(apiBaseUrl + "/api/loans/applications/" + encodeURIComponent(id) + "/business-photos/" + encodeURIComponent(photoId), { headers: auth(token) });
    if (!response.ok) throw new Error("You are not authorized to open this photo or the image is unavailable.");
    if ((response.headers.get("content-type") ?? "").startsWith("image/")) {
      const blob = await response.blob();
      return { url: URL.createObjectURL(blob), temporary: true };
    }
    const body = await response.json() as { url?: string };
    if (!body.url) throw new Error("Private photo link unavailable");
    return { url: body.url, temporary: false };
  },
  uploadBusinessPhotos: (token: string, id: string, photos: Record<string, string | string[]>) =>
    request<{ ok: boolean; photoTypes: string[] }>(
      "/api/loans/applications/" + encodeURIComponent(id) + "/business-photos",
      { method: "POST", headers: auth(token), body: JSON.stringify({ photoConsent: true, photos }) }, 120000),
  getApplicationDraft: (token: string) => request<{ draft: { data: import("../lib/loan-application-autosave").LoanApplicationFormDraft; updatedAt: string } | null; photos: Array<{ id: string; type: import("../lib/business-photos").BusinessPhotoType; position: number; mime: string; bytes: number; updatedAt: string }> }>("/api/loans/application-draft", { headers: auth(token) }),
  saveApplicationDraft: (token: string, draft: import("../lib/loan-application-autosave").LoanApplicationFormDraft) =>
    request<{ ok: boolean }>("/api/loans/application-draft", { method: "PUT", headers: auth(token), body: JSON.stringify({ draft }) }),
  uploadApplicationDraftPhoto: (token: string, type: import("../lib/business-photos").BusinessPhotoType, position: number, dataUrl: string) =>
    request<{ ok: boolean }>("/api/loans/application-draft/photos", { method: "POST", headers: auth(token), body: JSON.stringify({ type, position, dataUrl, photoConsent: true }) }, 120000),
  deleteApplicationDraftPhoto: (token: string, type: import("../lib/business-photos").BusinessPhotoType, position: number) =>
    request<void>("/api/loans/application-draft/photos/" + encodeURIComponent(type) + "/" + position, { method: "DELETE", headers: auth(token) }),
  accessApplicationDraftPhoto: async (token: string, photoId: string): Promise<File> => {
    const response = await fetch(apiBaseUrl + "/api/loans/application-draft/photos/" + encodeURIComponent(photoId), { headers: auth(token) });
    if (!response.ok) throw new Error("Saved draft photo is unavailable.");
    const payload = (response.headers.get("content-type") ?? "").startsWith("image/") ? null : await response.json() as { url?: string };
    const imageResponse = payload?.url ? await fetch(payload.url) : response;
    if (!imageResponse.ok) throw new Error("Saved draft photo is unavailable.");
    const blob = await imageResponse.blob();
    return new File([blob], "saved-business-photo." + (blob.type.split("/")[1] || "jpg"), { type: blob.type || "image/jpeg" });
  },
  deleteApplicationDraft: (token: string) => request<void>("/api/loans/application-draft", { method: "DELETE", headers: auth(token) }),
  uploadFinancialStatement: (token: string, id: string, data: {kind: "bank" | "mobile_money"; periodMonths: number; filename: string; dataUrl: string}) =>
    request<{ok:boolean;kind:string}>("/api/loans/applications/" + encodeURIComponent(id) + "/financial-statements", {method:"POST",headers:auth(token),body:JSON.stringify(data)},120000),
  listFinancialStatements: (token: string, id: string) =>
    request<{statements:Array<{id:string;kind:string;filename:string}>}>("/api/loans/applications/" + encodeURIComponent(id) + "/financial-statements",{headers:auth(token)}),
  submitApplication: (token: string, body: { amount: number; purpose: string; termDays: number; channel?: string; declaredMonthlyIncome: number; declaredMonthlyExpenses: number; existingDebtPayment: number; business: import("./types").BusinessProfile; referralSource?: string }) => request<{ application: LoanApplication }>("/api/loans/applications", { method: "POST", headers: auth(token), body: JSON.stringify(body) }),
  reviewBusiness: (token: string, id: string, status: "verified" | "rejected", notes: string) => request<{ application: LoanApplication }>(`/api/loans/applications/${id}/business-review`, { method: "POST", headers: auth(token), body: JSON.stringify({ status, notes }) }),
  decideApplication: (token: string, id: string, decision: "approved" | "rejected", notes = "Decision recorded by authorized staff") => request<{ application: LoanApplication }>("/api/loans/applications/decision", { method: "POST", headers: auth(token), body: JSON.stringify({ id, decision, notes }) }),
  getOfferCharges: (token: string, id: string) =>
    request<{charges:Array<{label:string;amount:number}>;feeTotal:number}>("/api/loans/" + encodeURIComponent(id) + "/offer-charges", {headers:auth(token)}),
  getLoanAgreementReceipt: (token: string, id: string) => request<{ signed: boolean; accepted?: boolean; acceptedAt: string | null; signedByName: string | null; signatureMethod: string | null; agreementVersion: string | null; legacyAcceptance?: boolean }>(`/api/loans/${id}/agreement/receipt`, { headers: auth(token) }),
  acceptLoanAgreement: (token: string, id: string, clientContext?: Record<string, unknown>) => request<{ ok: boolean; acceptedAt: string; agreementVersion: string; agreementHash: string }>(`/api/loans/${id}/agreement/accept`, { method: "POST", headers: auth(token), body: JSON.stringify({ clientContext }) }),
  acceptLoan: (token: string, id: string) => request<{ application: LoanApplication; disbursement?: { status: string; reference: string; uuid?: string; message?: string } }>(`/api/loans/${id}/accept`, { method: "POST", headers: auth(token) }),
  compliance: () => request<Compliance>("/api/compliance"),
  creditScore: (token: string) => request<CreditScore>("/api/credit/score", { headers: auth(token) }),
  quoteLoan: (token: string, amount: number, termDays: number) => request<LoanQuote>("/api/loans/quote", { method: "POST", headers: auth(token), body: JSON.stringify({ amount, termDays }) }),
  topupWallet: (token: string, amount: number) => request<{ balance: number }>("/api/wallet/topup", { method: "POST", headers: auth(token), body: JSON.stringify({ amount }) }),
  getTransactions: (token: string) => request<{ transactions: Array<Record<string, unknown>> }>("/api/transactions", { headers: auth(token) }),
  getReconciliationQueue: (token: string, status = "open") => request<{ transactions: Array<Record<string, unknown>> }>(`/api/admin/reconciliation${query({ status })}`, { headers: auth(token) }),
  listPayoutsAwaitingRelease: (token: string) => request<{ payouts: Array<{ batchId: string; applicationId: string; applicantName: string; phone: string; network: string; amount: number; netAmount: number; legs: number; createdAt: string }> }>("/api/loans/disbursements/awaiting-release", { headers: auth(token) }),
  listPayoutsNeedingAttention: (token: string) => request<{ payouts: Array<{ batchId: string; applicationId: string; applicantName: string; phone: string; status: string; amount: number; totalSettled: number; failureReason: string | null; canRetry: boolean; canCancel: boolean; updatedAt: string }> }>("/api/loans/disbursements/needing-attention", { headers: auth(token) }),
  retryPayout: (token: string, applicationId: string) => request<{ ok: boolean; result: { reason?: string; outcome?: string } }>(`/api/loans/${applicationId}/disbursement/retry`, { method: "POST", headers: auth(token) }),
  cancelPayout: (token: string, applicationId: string, reason: string) => request<{ ok: boolean; status: string }>(`/api/loans/${applicationId}/disbursement/cancel`, { method: "POST", headers: auth(token), body: JSON.stringify({ reason }) }),
  releasePayout: (token: string, applicationId: string) => request<{ ok: boolean; message: string }>(`/api/loans/${applicationId}/disbursement/release`, { method: "POST", headers: auth(token) }),
  listProviderReconciliationRuns: (token: string) => request<{ runs: Array<{ id: string; day: string; status: string; summary: Record<string, number>; error: string | null; exception_count: number; started_at: string }> }>("/api/admin/reconciliation/provider-runs", { headers: auth(token) }),
  getProviderReconciliationRun: (token: string, id: string) => request<{ run: { id: string; day: string; status: string; exceptions: Array<Record<string, unknown>> } }>(`/api/admin/reconciliation/provider-runs/${id}`, { headers: auth(token) }),
  runProviderReconciliation: (token: string, day: string) => request<{ id: string; status: string; error?: string }>("/api/admin/reconciliation/provider-runs", { method: "POST", headers: auth(token), body: JSON.stringify({ day }) }),
  listRefunds: (token: string) => request<{ refunds: Array<{ id: string; full_name: string; phone: string; amount: number; reason: string; status: string; failure_reason: string | null; created_at: string }>; refundable: Array<{ transactionId: string; customerName: string; reference: string; account: string; refundable: number }> }>("/api/admin/refunds", { headers: auth(token) }),
  requestRefund: (token: string, input: { sourceTransactionId: string; amount: number; reason: string }) => request<{ id: string; status: string }>("/api/admin/refunds", { method: "POST", headers: auth(token), body: JSON.stringify(input) }),
  approveRefund: (token: string, id: string) => request<{ status: string; reference: string; message: string }>(`/api/admin/refunds/${id}/approve`, { method: "POST", headers: auth(token) }),
  cancelRefund: (token: string, id: string) => request<{ ok: boolean }>(`/api/admin/refunds/${id}/cancel`, { method: "POST", headers: auth(token) }),
  getLiquidity: (token: string) => request<{ generatedAt: string; wallet: { availableUgx: number | null; source: string }; committed: { awaitingRelease: number; inFlight: number; total: number }; freeAfterCommitments: number | null; expectedInflows: { weekly: Array<{ weekStarting: string; expected: number; loans: number }>; overdueCollectible: number; excludedOver90: number }; portfolioOutstanding: number }>("/api/admin/liquidity", { headers: auth(token) }),
  verifyReconciliationWithProvider: (token: string, id: string) => request<{ lookup: "found" | "not_found" | "error"; providerStatus?: string; message?: string; settlement?: { httpStatus: number; body: Record<string, unknown> } }>(`/api/admin/reconciliation/${id}/verify`, { method: "POST", headers: auth(token) }),
  reviewReconciliation: (token: string, id: string, note: string) => request<{ ok: boolean; status: string }>(`/api/admin/reconciliation/${id}/review`, { method: "POST", headers: auth(token), body: JSON.stringify({ note }) }),
  getTransactionJournal: (token: string, id: string) => request<{ journal: Record<string, unknown> | null }>(`/api/admin/reconciliation/${id}/journal`, { headers: auth(token) }),
  getRepayment: (token: string) => request<{ repayment: null | (Record<string, unknown> & { collection: { stage: string; label: string; daysToDue: number } }) }>("/api/loans/repayment", { headers: auth(token) }),
  getPaymentFees: (token: string, applicationId: string) => request<{ paymentFees: PaymentFeeDisclosure | null }>(`/api/loans/${encodeURIComponent(applicationId)}/payment-fees`, { headers: auth(token) }),
  quoteRepayment: (token: string, amount: number) => request<PaymentQuote>("/api/loans/repayment/payment-quote", { method: "POST", headers: auth(token), body: JSON.stringify({ amount }) }),
  payRepayment: (token: string, amount?: number, feeConsent?: Pick<PaymentQuote, "policyVersion" | "totalDebit">) => request<{ repayment: Record<string, unknown> | null; attempt: { success: boolean; reason: string }; isPartial?: boolean; isPending?: boolean; amount?: number; reference?: string; uuid?: string; message?: string }>("/api/loans/repayment/pay", { method: "POST", headers: auth(token), body: JSON.stringify({ amount, feeConsent }) }),
  requestTopUp: (token: string, body: { amount: number; term_days: number; purpose: string; disbursement_method: string }) => request<{ success?: boolean; reason?: string; code?: string }>("/api/loans/top-up", { method: "POST", headers: auth(token), body: JSON.stringify(body) }),
  getNotifications: (token: string) => request<{ notifications: AppNotification[] }>("/api/notifications", { headers: auth(token) }),
  markNotificationRead: (token: string, id: string) => request<{ ok: true }>(`/api/notifications/${id}/read`, { method: "POST", headers: auth(token) }),
  markAllNotificationsRead: (token: string) => request<{ ok: true }>("/api/notifications/read-all", { method: "POST", headers: auth(token) }),
  getAdminStats: (token: string) => request<AdminStats>("/api/admin/stats", { headers: auth(token) }),
  getCustomers: (token: string) => request<{ customers: CustomerRow[] }>("/api/admin/customers", { headers: auth(token) }),
  getInvestorReport: (token: string, range?: { start?: string; end?: string }) => request<InvestorReport>(`/api/admin/investor-report${query(range ?? {})}`, { headers: auth(token) }),
  getCreditOperationsDashboard: (token: string) => request<{ level: number; role: string; counts: Record<string, number>; queue: Array<Record<string, unknown>> }>("/api/operations/dashboard", { headers: auth(token) }),
  assignCreditApplication: (token: string, applicationId: string, assigneeId: string, level: number) => request<{ ok: boolean; level: number; assignee: Record<string, unknown> }>(`/api/operations/applications/${applicationId}/assign`, { method: "POST", headers: auth(token), body: JSON.stringify({ assigneeId, level }) }),
  getCreditCase: (token: string, applicationId: string) => request<Record<string, unknown>>(`/api/operations/applications/${applicationId}`, { headers: auth(token) }),
  saveFieldEvaluation: (token: string, applicationId: string, body: Record<string, unknown>) => request<{ ok: boolean; evaluationId: string; version: number }>(`/api/operations/applications/${applicationId}/evaluation`, { method: "POST", headers: auth(token), body: JSON.stringify(body) }),
  uploadFieldEvidence: (token: string, applicationId: string, body: { evidenceType: string; dataUrl: string; gpsLatitude?: number | null; gpsLongitude?: number | null; capturedAt?: string | null }) => request<{ evidence: Record<string, unknown> }>(`/api/operations/applications/${applicationId}/evidence`, { method: "POST", headers: auth(token), body: JSON.stringify(body) }),
  submitCreditReview: (token: string, applicationId: string, body: { narrative: string; nextAssigneeId: string; recommendedAmount?: number; recommendedTermDays?: number }) => request<{ ok: boolean; fromLevel: number; toLevel: number; assignee: Record<string, unknown> }>(`/api/operations/applications/${applicationId}/submit`, { method: "POST", headers: auth(token), body: JSON.stringify(body) }),
  decideCreditReview: (token: string, applicationId: string, body: { action: "return" | "reject" | "approve"; narrative: string; returnToLevel?: number; assigneeId?: string; recommendedAmount?: number; recommendedTermDays?: number }) => request<{ ok: boolean; status: string; canonicalDecisionRequired?: boolean; canonicalEndpoint?: string }>(`/api/operations/applications/${applicationId}/decision`, { method: "POST", headers: auth(token), body: JSON.stringify(body) }),
  getApplicationThread: (token: string, applicationId: string) => request<{ messages: Array<Record<string, unknown>> }>(`/api/operations/applications/${applicationId}/messages`, { headers: auth(token) }),
  postApplicationMessage: (token: string, applicationId: string, content: string, recipientId?: string, messageType: "internal" | "customer" = "internal") => request<{ message: Record<string, unknown> }>(`/api/operations/applications/${applicationId}/messages`, { method: "POST", headers: auth(token), body: JSON.stringify({ content, recipientId, messageType }) }),
  searchCreditOperations: (token: string, q: string) => request<{ customers: Array<Record<string, unknown>>; applications: Array<Record<string, unknown>>; businesses: Array<Record<string, unknown>> }>(`/api/operations/search${query({ q })}`, { headers: auth(token) }),
  getCustomer360: (token: string, customerId: string) => request<Record<string, unknown>>(`/api/operations/customers/${customerId}/360`, { headers: auth(token) }),
  getFieldEvidenceAccess: (token: string, evidenceId: string) => request<{ url?: string; expiresInSeconds?: number }>(`/api/operations/evidence/${evidenceId}/access`, { headers: auth(token) }),
};

export const api = nodeApi;
