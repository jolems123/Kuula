import type { BusinessProfile } from "../api/types";

/**
 * Lightweight cross-screen selection store. Ephemeral review selections are kept
 * in memory only; resumable loan-form progress is handled by loan-application-autosave.
 */

export interface SelectedTransaction {
  id: string;
  type: string;
  amount: number;
  status: string;
  reference: string;
  createdAt: string;
}

let _selectedTransaction: SelectedTransaction | null = null;
// Only the id outlives a reload, so the page reopens the same transaction rather than the newest one.
const TRANSACTION_ID_KEY = "kuula:selected-transaction";
export function setSelectedTransaction(txn: SelectedTransaction | null): void {
  _selectedTransaction = txn;
  try { if (txn) sessionStorage.setItem(TRANSACTION_ID_KEY, txn.id); else sessionStorage.removeItem(TRANSACTION_ID_KEY); } catch { /* storage unavailable */ }
}
export function getSelectedTransactionId(): string | null {
  try { return _selectedTransaction?.id ?? sessionStorage.getItem(TRANSACTION_ID_KEY); } catch { return _selectedTransaction?.id ?? null; }
}
export function getSelectedTransaction(): SelectedTransaction | null { return _selectedTransaction; }

export interface PaymentResult {
  amount: number;
  loanCredit?: number;
  customerFee?: number;
  reference: string;
  method: string;
  status: string;
  dateISO: string;
}
let _lastPayment: PaymentResult | null = null;
export function setLastPayment(p: PaymentResult | null): void { _lastPayment = p; }
export function getLastPayment(): PaymentResult | null { return _lastPayment; }

export interface LoanDraft {
  amount: number;
  termDays: number;
  purpose: string;
  channel: string;
  employmentStatus: string;
  occupationOrBusiness: string;
  employerOrBusinessName: string;
  workDuration: string;
  incomeSource: string;
  repaymentSource: string;
  declaredMonthlyIncome: number;
  declaredMonthlyExpenses: number;
  existingDebtPayment: number;
  business: BusinessProfile;
}
export interface LoanCalculatorSelection {
  amount: number;
  termDays: number;
  purpose: string;
}
let _lastSubmittedApplicationId: string | null = null;
export function setLastSubmittedApplicationId(id: string | null) { _lastSubmittedApplicationId = id; }
export function getLastSubmittedApplicationId(): string | null { return _lastSubmittedApplicationId; }
let _selectedLoanApplicationId: string | null = null;
export function setSelectedLoanApplicationId(id: string | null) { _selectedLoanApplicationId = id; }
export function getSelectedLoanApplicationId(): string | null { return _selectedLoanApplicationId; }
let _loanDraft: LoanDraft | null = null;
export function setLoanDraft(value: LoanDraft | null): void { _loanDraft = value; }
export function getLoanDraft(): LoanDraft | null { return _loanDraft; }
let _loanCalculatorSelection: LoanCalculatorSelection | null = null;
export function setLoanCalculatorSelection(value: LoanCalculatorSelection | null): void { _loanCalculatorSelection = value; }
export function getLoanCalculatorSelection(): LoanCalculatorSelection | null { return _loanCalculatorSelection; }

export interface CreditUseSelection {
  productCode: string;
  productName: string;
  category: string;
  description: string;
  minAmount: number;
  maxAmount: number;
  customerLimit: number;
  minTermDays: number;
  maxTermDays: number;
  partnerRequired: boolean;
  disbursementMode: string;
}
let _creditUseSelection: CreditUseSelection | null = null;
export function setCreditUseSelection(value: CreditUseSelection | null): void { _creditUseSelection = value; }
export function getCreditUseSelection(): CreditUseSelection | null { return _creditUseSelection; }

export interface PartnerSelection {
  partnerCode: string;
  partnerName: string;
  partnerType: string;
  locationId?: string | null;
  locationName?: string | null;
}
let _partnerSelection: PartnerSelection | null = null;
export function setPartnerSelection(value: PartnerSelection | null): void { _partnerSelection = value; }
export function getPartnerSelection(): PartnerSelection | null { return _partnerSelection; }

export interface AdminMfaChallenge {
  challengeToken: string;
  destination: string;
}
let _adminMfaChallenge: AdminMfaChallenge | null = null;
export function setAdminMfaChallenge(value: AdminMfaChallenge | null): void { _adminMfaChallenge = value; }
export function getAdminMfaChallenge(): AdminMfaChallenge | null { return _adminMfaChallenge; }

export interface CreditOperationsSelection {
  applicationId: string;
  applicantName?: string;
  customerId?: string;
}
let _creditOperationsSelection: CreditOperationsSelection | null = null;
export function setCreditOperationsSelection(value: CreditOperationsSelection | null): void { _creditOperationsSelection = value; }
export function getCreditOperationsSelection(): CreditOperationsSelection | null { return _creditOperationsSelection; }

let _customer360Id: string | null = null;
export function setCustomer360Id(value: string | null): void { _customer360Id = value; }
export function getCustomer360Id(): string | null { return _customer360Id; }

export function clearSelectionState(): void {
  // A loan draft belongs to the customer and survives secure sign-out.
  clearBusinessPhotos();
  clearAllBusinessPhotoApplicationIds();
  _selectedTransaction = null;
  _lastPayment = null;
  _loanDraft = null;
  _lastSubmittedApplicationId = null;
  _selectedLoanApplicationId = null;
  _loanCalculatorSelection = null;
  _creditUseSelection = null;
  _partnerSelection = null;
  _adminMfaChallenge = null;
  _creditOperationsSelection = null;
  _customer360Id = null;
}
import { clearBusinessPhotos, clearAllBusinessPhotoApplicationIds } from "./business-photos";
