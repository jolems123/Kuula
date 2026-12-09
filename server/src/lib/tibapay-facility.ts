import { AppError } from "../middleware/error-handler.js";
import { reviewPolicy } from "./tibapay-credit-review.js";
import { hashTerms, proposalEnabled } from "./tibapay-proposal.js";

/**
 * Binding healthcare financing on Kuula's production loan engine.
 *
 * A TibaPay facility is a normal Kuula loan application with a direct-payee partner
 * request whose payee is the verified hospital. This module holds the pure rules:
 * configuration gates, the exact agreement derived from an approved proposal, and
 * the installment view of Kuula's single repayment ledger row. Database work lives in
 * the routes so every state change shares one transaction with its outbox event.
 */

export const LENDER_LEGAL_NAME = "Kuula Microfinance Company Limited";
export const HEALTHCARE_PRODUCT_CODE = "UG_HEALTH_TIBAPAY";
export const TIBAPAY_PARTNER_CODE = "TIBAPAY_UG";
export const FACILITY_STATES = ["offered", "accepted", "reserved", "disbursing", "active", "closed", "expired", "declined", "cancelled"] as const;
export type FacilityState = typeof FACILITY_STATES[number];
export const OPEN_FACILITY_STATES: FacilityState[] = ["offered", "accepted", "reserved", "disbursing", "active"];
export const DAY_MS = 86_400_000;

function positiveInteger(env: NodeJS.ProcessEnv, name: string, min: number, max: number): number {
  const raw = env[name];
  if (!raw || !/^\d+$/.test(raw)) throw new AppError("Healthcare financing is not activated: approved " + name + " is missing", 503);
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < min || value > max) throw new AppError("Healthcare financing is not activated: " + name + " is outside the permitted range", 503);
  return value;
}

/** Every money-affecting step needs the full approved configuration; nothing defaults. */
export function originationConfig(env: NodeJS.ProcessEnv = process.env) {
  if (!proposalEnabled(env) || env.TIBAPAY_ORIGINATION_ENABLED !== "true") throw new AppError("Healthcare financing is not enabled", 404);
  const policy = reviewPolicy(env);
  const agreementVersion = env.TIBAPAY_AGREEMENT_VERSION;
  if (!agreementVersion || !/^[A-Za-z0-9._-]{6,60}$/.test(agreementVersion)) throw new AppError("Healthcare financing is not activated: approved TIBAPAY_AGREEMENT_VERSION is missing", 503);
  const approvalRef = env.TIBAPAY_AGREEMENT_APPROVAL_REF;
  if (!approvalRef || !/^[A-Za-z0-9._:/-]{6,120}$/.test(approvalRef)) throw new AppError("Healthcare financing is not activated: TIBAPAY_AGREEMENT_APPROVAL_REF is missing", 503);
  return {
    policy,
    agreementVersion,
    approvalRef,
    offerValidityHours: positiveInteger(env, "TIBAPAY_OFFER_VALIDITY_HOURS", 1, 168),
    portfolioCap: positiveInteger(env, "TIBAPAY_PORTFOLIO_CAP_UGX", 20_000, 100_000_000_000),
  };
}

/** Disbursement additionally requires Kuula's own real-money switch. */
export function settlementEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  try { originationConfig(env); } catch { return false; }
  return env.TIBAPAY_SETTLEMENT_ENABLED === "true" && env.REAL_MONEY_ENABLED === "true";
}

export function requireSettlement(env: NodeJS.ProcessEnv = process.env) {
  const config = originationConfig(env);
  if (env.TIBAPAY_SETTLEMENT_ENABLED !== "true" || env.REAL_MONEY_ENABLED !== "true") {
    throw new AppError("Hospital settlement is not activated for healthcare financing", 503);
  }
  return config;
}

interface ProposalTerms {
  version: string; lender: string; currency: string; billRef: string; hospitalRef: string; policyVersion: string;
  principal: number; installments: number; annualNominalRateBps: number; fees: number; total: number;
  schedule: Array<{ month: number; principal: number; interest: number; total: number }>;
}

export function readProposalTerms(value: unknown): ProposalTerms {
  const t = value as ProposalTerms;
  const whole = (n: unknown) => typeof n === "number" && Number.isSafeInteger(n) && n >= 0;
  if (!t || t.version !== "tibapay-proposal-v1" || t.currency !== "UGX" || t.lender !== LENDER_LEGAL_NAME || t.fees !== 0 ||
      !whole(t.principal) || t.principal <= 0 || !whole(t.total) || !whole(t.annualNominalRateBps) ||
      !Number.isInteger(t.installments) || t.installments < 1 || t.installments > 3 ||
      !Array.isArray(t.schedule) || t.schedule.length !== t.installments) {
    throw new AppError("Approved proposal terms are invalid", 409);
  }
  let principal = 0, total = 0;
  t.schedule.forEach((row, index) => {
    if (row.month !== index + 1 || !whole(row.principal) || !whole(row.interest) || row.total !== row.principal + row.interest) throw new AppError("Approved proposal schedule is invalid", 409);
    principal += row.principal; total += row.total;
  });
  if (principal !== t.principal || total !== t.total) throw new AppError("Approved proposal totals do not reconcile", 409);
  return t;
}

/**
 * The binding agreement is the approved proposal, unchanged, plus the disclosures and
 * identifiers a contract needs. Installments fall due 30, 60 and 90 days after the
 * hospital settlement is confirmed, because no debt exists before the hospital is paid.
 */
export function buildAgreementTerms(input: {
  proposalTerms: unknown; proposalHash: string; applicationId: string; agreementNumber: string; borrowerName: string;
  borrowerId: string; offerExpiresAt: Date; agreementVersion: string; approvalRef: string;
  destination: { sourceHash: string; maskedAccount: string; network: string; profileId: string };
}) {
  const p = readProposalTerms(input.proposalTerms);
  const interest = p.total - p.principal;
  return {
    agreementVersion: input.agreementVersion,
    approvalRef: input.approvalRef,
    lender: LENDER_LEGAL_NAME,
    product: HEALTHCARE_PRODUCT_CODE,
    applicationId: input.applicationId,
    agreementNumber: input.agreementNumber,
    borrowerId: input.borrowerId,
    borrowerName: input.borrowerName,
    proposalHash: input.proposalHash,
    policyVersion: p.policyVersion,
    currency: "UGX",
    principal: p.principal,
    interest,
    fees: 0,
    totalRepayment: p.total,
    annualNominalRateBps: p.annualNominalRateBps,
    interestMethod: "declining_balance_monthly",
    installments: p.installments,
    termDays: p.installments * 30,
    schedule: p.schedule.map((row) => ({ ...row, dueDaysAfterSettlement: row.month * 30 })),
    disbursement: {
      method: "direct_payee",
      payee: "hospital",
      hospitalRef: p.hospitalRef,
      billRef: p.billRef,
      destinationSourceHash: input.destination.sourceHash,
      destinationProfileId: input.destination.profileId,
      destinationMasked: input.destination.maskedAccount,
      destinationNetwork: input.destination.network,
      borrowerReceivesCash: false,
    },
    offerExpiresAt: input.offerExpiresAt.toISOString(),
    legalTerms: {
      noOtherCharges: "No fee, charge or penalty applies other than the interest shown in this schedule.",
      debtStart: "The loan begins only when the payment provider confirms that the hospital was paid. If that payment fails, you owe nothing.",
      repayment: "Provider-confirmed payments reduce the balance. Interest is settled first, then principal. Any excess is held for you and refunded on request.",
      earlySettlement: "You may repay early at any time. Interest is never charged on principal you have already repaid.",
      defaultAndRecovery: "Kuula may send reminders to you only and will use lawful recovery procedures. Kuula will never contact relatives, local officials, employers or guarantors about this debt.",
      disputes: "You may complain through Kuula Support or TibaPay Support and you keep all statutory remedies.",
      dataSharing: "Kuula and TibaPay share only the bill reference, amounts, status and repayment information needed to service this loan.",
    },
  };
}

export type AgreementTerms = ReturnType<typeof buildAgreementTerms>;

export function agreementHash(terms: unknown): string { return hashTerms(terms); }

export function readAgreementTerms(value: unknown): AgreementTerms {
  const t = value as AgreementTerms;
  if (!t || typeof t !== "object" || t.lender !== LENDER_LEGAL_NAME || t.product !== HEALTHCARE_PRODUCT_CODE || t.currency !== "UGX" ||
      !Array.isArray(t.schedule) || t.disbursement?.method !== "direct_payee") throw new AppError("Stored healthcare agreement is invalid", 409);
  return t;
}

export interface InstallmentView {
  installment: number; dueDate: string | null; principal: number; interest: number; amount: number;
  paid: number; outstanding: number; status: "scheduled" | "due" | "overdue" | "paid" | "partially_paid" | "not_started";
}

/**
 * Kuula keeps one repayment row per loan; payments are applied in schedule order, so
 * installment status is derived from cumulative paid versus cumulative due.
 */
export function installmentView(terms: AgreementTerms, settledAt: Date | null, totalPaid: number, now = new Date()): {
  installments: InstallmentView[]; overdueAmount: number; nextDue: InstallmentView | null; daysPastDue: number;
} {
  let remaining = Math.max(0, Math.round(totalPaid));
  let overdueAmount = 0;
  let oldestOverdue: Date | null = null;
  const rows = terms.schedule.map((row) => {
    const paid = Math.min(row.total, remaining);
    remaining -= paid;
    const outstanding = row.total - paid;
    const due = settledAt ? new Date(settledAt.getTime() + row.dueDaysAfterSettlement * DAY_MS) : null;
    let status: InstallmentView["status"];
    if (!due) status = "not_started";
    else if (outstanding === 0) status = "paid";
    else if (due.getTime() < now.getTime()) { status = "overdue"; overdueAmount += outstanding; if (!oldestOverdue) oldestOverdue = due; }
    else if (due.getTime() - now.getTime() <= 7 * DAY_MS) status = paid > 0 ? "partially_paid" : "due";
    else status = paid > 0 ? "partially_paid" : "scheduled";
    return { installment: row.month, dueDate: due ? due.toISOString() : null, principal: row.principal, interest: row.interest, amount: row.total, paid, outstanding, status };
  });
  const nextDue = rows.find((row) => row.outstanding > 0) ?? null;
  const daysPastDue = oldestOverdue ? Math.floor((now.getTime() - (oldestOverdue as Date).getTime()) / DAY_MS) : 0;
  return { installments: rows, overdueAmount, nextDue, daysPastDue };
}

/** Accepted-term recheck performed before any money is committed or released. */
export function assertApplicationMatchesAgreement(terms: AgreementTerms, application: { amount: bigint; total: bigint; interest: bigint; termDays: number; serviceFee: bigint }) {
  if (Number(application.amount) !== terms.principal || Number(application.total) !== terms.totalRepayment ||
      Number(application.interest) !== terms.interest || application.termDays !== terms.termDays || Number(application.serviceFee) !== 0) {
    throw new AppError("The loan record no longer matches the signed healthcare agreement", 409);
  }
}

export function uuidParam(value: unknown, label = "reference"): string {
  const text = String(value ?? "");
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(text)) throw new AppError("Invalid " + label, 400);
  return text.toLowerCase();
}

export function rationale(value: unknown, min = 20): string {
  if (typeof value !== "string" || value.trim().length < min || value.length > 1000) throw new AppError("Record a meaningful reason (at least " + min + " characters)", 400);
  return value.trim();
}
