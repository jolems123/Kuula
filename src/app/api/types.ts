/** Shared Node API response types. */
import { isSessionRejection, reportSessionRejection } from "../lib/session-end";
import type { UserProfile, CreditProfile, LoanProfile, Message, Role } from "../context/AppContext";

export interface SessionPayload {
  token: string;
  refreshToken: string;
  accessExpiresInSeconds?: number;
  role: Role;
  user: UserProfile;
  credit: CreditProfile | null;
  loan: LoanProfile | null;
  messages: Message[];
  unreadNotifications: number;
}

export type StaffRole =
  | "administrator"
  | "credit_manager"
  | "final_approver"
  | "loan_officer"
  | "kyc_officer"
  | "finance"
  | "collections"
  | "support"
  | "super_admin"
  | "admin"
  | "manager"
  | "officer";

export interface StaffMember {
  id: string;
  fullName: string;
  phone: string | null;
  email: string | null;
  role: StaffRole;
  phoneVerified: boolean;
  createdAt: string;
  deletedAt: string | null;
  status: "active" | "invited" | "pending_approval" | "deactivated";
}

export interface BusinessProfile {
  businessName: string;
  applicantPosition: string;
  locationSource: "gps" | "manual" | "none";
  locationCapturedAt: string | null;
  locationAccuracyMeters: number | null;
  sector: string;
  tradingAs: "registered" | "informal";
  registrationNumber: string;
  tradingMonths: number;
  district: string;
  physicalAddress: string;
  latitude?: number | null;
  longitude?: number | null;
  goodsOrServices: string;
  customerType: string;
  primarySuppliers: string;
  supplierPaymentTerms: string;
  salesFrequency: "daily" | "weekly" | "monthly" | "seasonal" | "unknown";
  seasonalPattern: string;
  lowSeasonMonthlySales: number;
  inventoryCost: number;
  rentCost: number;
  wagesCost: number;
  otherOperatingCosts: number;
  otherDebtDetails: string;
  staffCount: number;
  monthlySales: number;
  monthlyBusinessExpenses: number;
  monthlyExistingDebt: number;
  preferredRepaymentFrequency: "daily" | "weekly" | "biweekly" | "monthly" | "at_maturity";
  useOfFunds: {
    stock: number;
    equipment: number;
    operations: number;
    expansion: number;
    other: number;
  };
  loanUse: string;
  expenditureItems?: { category: "stock" | "equipment" | "operations" | "expansion" | "other"; description: string; amount: number }[];
  repaymentPlan: string;
  /** Contacts are nominations only. They do not create a guarantee or liability. */
  guarantors?: { name: string; phone: string }[];
}

export interface BusinessDetails extends Omit<BusinessProfile, "monthlySales" | "monthlyBusinessExpenses" | "monthlyExistingDebt"> {}

export interface LoanApplication {
  id: string;
  /** Facility reference shared with repayments and transactions; null before a payout is requested. */
  loanId?: string | null;
  agreementNumber?: string;
  applicantId: string;
  applicantName: string;
  amount: number;
  purpose: string;
  termDays: number;
  channel: string;
  /** Allowlisted partner that referred the application, e.g. "tendlo". */
  referralSource?: string | null;
  disbursementMethod?: string;
  employmentStatus?: string | null;
  occupationOrBusiness?: string | null;
  employerOrBusinessName?: string | null;
  workDuration?: string | null;
  incomeSource?: string | null;
  repaymentSource?: string | null;
  reviewLevel?: number | null;
  reviewStage?: string | null;
  agreementAccepted?: boolean;
  agreementAcceptedAt?: string | null;
  status: "pending" | "resubmitted" | "offered" | "disbursing" | "approved" | "rejected" | "active" | "paid" | "overdue" | "failed" | "expired" | "cancelled";
  /** Null until an offer is priced. */
  total: number | null;
  apr?: number | null;
  interest?: number | null;
  serviceFee?: number | null;
  createdAt: string;
  decidedAt: string | null;
  decisionNotes: string | null;
    offerExpiresAt?: string | null;
    dueDate?: string | null;
  underwritingStatus?: string | null;
  businessProfile?: BusinessProfile | null;
  businessReviewStatus?: "not_required" | "pending" | "verified" | "rejected";
  businessReviewNotes?: string | null;
  businessReviewedAt?: string | null;
  partnerFinancingRequestId?: string | null;
  partnerName?: string | null;
  partnerLocationName?: string | null;
  payeeName?: string | null;
  invoiceReference?: string | null;
}

export interface LoanQuote {
  principal: number;
  termDays: number;
  apr: number;
  aprPercent: number;
  monthlyRatePercent: number;
  interest: number;
  fee: number;
  total: number;
  compound: boolean;
}

export interface CreditScore {
  score: number;
  maxScore: number;
  tier: string;
  percentile: number;
  factors: Array<{
    key: string;
    label: string;
    detail: string;
    weightPercent: number;
    contribution: number;
    ratingPercent: number;
    available?: boolean;
  }>;
}

export interface Compliance {
  maxAprPercent: number;
  appleAprCapPercent: number;
  minTermDays: number;
  googleMinTermDays: number;
  compound: boolean;
  dataRetentionYears: number;
}

export interface KuulaMarket {
  code: string;
  countryName: string;
  currency: string;
  dialingCode: string;
  defaultLocale?: string;
  status?: string;
}

export interface GrowthLine {
  totalLimit: number;
  availableLimit: number;
  status: "identity_required" | "data_required" | "building" | "available" | "in_use" | string;
  reviewedAt: string;
  expiresAt: string;
}

export interface CreditPass {
  score: number;
  provisional?: boolean;
  factors?: CreditScore["factors"];
  maxScore: number;
  tier: string;
  percentile: number;
  kycLevel: string;
  repaymentRate: number;
  availableLimit?: number;
  signals: {
    identityVerified?: boolean;
    phoneVerified?: boolean;
    kycVerified?: boolean;
    mobileMoneyEvidence?: boolean;
    mobileMoneyMonths?: number;
    mobileMoneyTransactions?: number;
    scoreProvisional?: boolean;
    scoringModel?: string;
    loansRepaid?: number;
    loansTotal?: number;
    [key: string]: unknown;
  };
  updatedAt: string;
}

export interface CreditProduct {
  id: string;
  code: string;
  marketCode: string;
  name: string;
  category: "business" | "health" | "agriculture" | "education" | "essentials" | string;
  purposeType: string;
  description: string;
  minAmount: number;
  maxAmount: number;
  customerLimit: number;
  minTermDays: number;
  maxTermDays: number;
  disbursementMode: string;
  partnerRequired: boolean;
  status: string;
  metadata: Record<string, unknown>;
}

export interface KuulaPartnerLocation {
  id: string;
  name: string;
  district: string | null;
  country: string;
  phone: string | null;
  metadata: Record<string, unknown>;
}

export interface KuulaPartner {
  id: string;
  code: string;
  marketCode: string;
  name: string;
  partnerType: string;
  settlementMode: string;
  metadata: Record<string, unknown>;
  locations: KuulaPartnerLocation[];
}

export interface NetworkOverview {
  market: KuulaMarket;
  growthLine: GrowthLine;
  creditPass: CreditPass;
  products: CreditProduct[];
  partners: KuulaPartner[];
  activeFinancing: null | {
    id: string;
    purpose: string;
    amount: number;
    total: number;
    status: string;
    dueDate: string | null;
  };
  nextPayment: null | {
    amount: number;
    dueDate: string;
    status: string;
  };
  recentPartnerRequests: Array<{
    id: string;
    purpose: string;
    amount: number;
    status: string;
    createdAt: string;
  }>;
}

export interface PartnerFinancingRequestInput {
  marketCode?: string;
  productCode: string;
  partnerCode: string;
  partnerLocationId?: string | null;
  invoiceReference: string;
  purpose: string;
  amount: number;
  termDays: number;
  declaredMonthlyIncome: number;
  declaredMonthlyExpenses: number;
  existingDebtPayment: number;
  externalReference?: string | null;
}

export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = "ApiError";
    if (isSessionRejection(status, message)) reportSessionRejection();
  }
}
