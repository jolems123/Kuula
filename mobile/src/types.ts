/** The parts of Kuula's API this app reads. Loan and business shapes are shared with the web app. */
import type { BusinessDetails, BusinessProfile, LoanApplication } from "../../src/app/api/types";
import type { BusinessLoanPurposeOption } from "../../src/app/lib/business-loan-purpose";
export type { BusinessDetails, BusinessProfile, LoanApplication, Compliance, NetworkOverview } from "../../src/app/api/types";

export interface User {
  id: string; role: string; initials: string; fullName: string; phone: string; email: string | null;
  hasPin?: boolean; hasPassword?: boolean; nationalId: string; dateOfBirth: string; district: string;
  occupation: string; physicalAddress?: string; memberSince: string; verified: boolean;
}
export interface LoanSummary { availableCredit: number; totalLoansCount: number }
export interface ChatMessage { id: string; senderId: string; receiverId: string; content: string; createdAt: string; isRead: boolean }
export interface SessionPayload {
  token: string; refreshToken: string; accessExpiresInSeconds?: number; role: string; user: User;
  loan: LoanSummary | null; unreadNotifications: number;
}
export type PhotoType = "exterior" | "interior" | "stock_equipment" | "collateral_asset" | "applicant_at_business";
export interface Photo { uri: string; dataUrl: string }
export type Photos = Partial<Record<PhotoType, Photo[]>>;

export interface LoanForm {
  amount: number; termDays: number; purpose: BusinessLoanPurposeOption; purposes?: BusinessLoanPurposeOption[]; otherPurpose: string;
  method: string; employmentStatus: string; occupationOrBusiness: string; employerOrBusinessName: string; workDuration: string;
  incomeSource: string; repaymentSource: string; income: number; expenses: number; existingDebt: number; businessDetails?: BusinessDetails;
}
export interface LoanSubmission {
  amount: number; termDays: number; purpose: string; channel: string; employmentStatus: string; occupationOrBusiness: string;
  employerOrBusinessName: string; workDuration: string; incomeSource: string; repaymentSource: string;
  declaredMonthlyIncome: number; declaredMonthlyExpenses: number; existingDebtPayment: number; business: BusinessProfile;
}
export interface Disbursement {
  id: string; status: string; network: string; approvedAmount: number; netDisbursement?: number; totalSettled: number;
  legs: Array<{ id: string; sequence: number; amount: number; status: string }>;
}
export interface PaymentFees { policyVersion: string; principal: number; payoutFee: number; netDisbursement: number; collectionBps: number }
export interface PaymentQuote { policyVersion: string; loanCredit: number; customerFee: number; totalDebit: number }
export interface Repayment { loanId?: string; total?: number; amountPaid?: number; amount_paid?: number; due_date?: string; collection?: { stage: string; label: string; daysToDue: number } }
export interface AgreementReceipt { signed: boolean; accepted?: boolean; acceptedAt: string | null; signedByName: string | null; signatureMethod: string | null; agreementVersion?: string | null }
export interface Txn {
  id: string; type: string; amount: number; status: string; reference: string; createdAt: string;
  loanId?: string; customerFee?: number; providerFee?: number; providerStatus?: string;
}
export interface Notice { id: string; title: string; body: string; type: string; isRead: boolean; createdAt: string }
export interface Preferences { repaymentReminders: boolean; overdueAlerts: boolean }
export interface KycStatus { status?: string; version?: number; decisionReason?: string | null; loanEligible?: boolean; method?: string }
export type { LoanApplication as Loan };
