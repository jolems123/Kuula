import AsyncStorage from "@react-native-async-storage/async-storage";
import type { LoanForm, LoanSubmission, Photos } from "../types";

// The unfinished form is kept on the phone and on the server. Photos stay in memory here and are
// saved to the server once the customer agrees; they are never written to the phone by Kuula.
const formKey = (userId: string) => `kuula:loan-application-draft:v1:${userId}`;
const sentKey = (userId: string) => `kuula:submitted-application:${userId}`;

export async function readForm(userId: string): Promise<LoanForm | null> {
  try {
    const form = JSON.parse(await AsyncStorage.getItem(formKey(userId)) ?? "null") as LoanForm | null;
    return form && Number.isFinite(form.amount) && Number.isFinite(form.termDays) && typeof form.purpose === "string" ? form : null;
  } catch { return null; }
}
export const saveForm = (userId: string, form: LoanForm) => AsyncStorage.setItem(formKey(userId), JSON.stringify(form));
export const clearForm = (userId: string) => AsyncStorage.multiRemove([formKey(userId), sentKey(userId)]).catch(() => undefined);

/** Set as soon as the server accepts an application, so a lost connection can never create a second one. */
export const readSentLoan = (userId: string) => AsyncStorage.getItem(sentKey(userId)).catch(() => null);
export const rememberSentLoan = (userId: string, loanId: string) => AsyncStorage.setItem(sentKey(userId), loanId).catch(() => undefined);

let held: { photos: Photos; consent: boolean; submission: LoanSubmission | null } = { photos: {}, consent: false, submission: null };
export const heldPhotos = () => held;
export function holdPhotos(photos: Photos, consent: boolean): void { held = { ...held, photos, consent }; }
export function holdSubmission(submission: LoanSubmission | null): void { held = { ...held, submission }; }
export function clearPhotos(): void { held = { photos: {}, consent: false, submission: null }; }
