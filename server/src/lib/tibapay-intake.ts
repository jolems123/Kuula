import { createHash, randomBytes } from "node:crypto";
import { AppError } from "../middleware/error-handler.js";

export const CONSENT_VERSION = "tibapay-intake-v2";
export const CONSENT_TEXT = "I authorize Kuula and TibaPay to link my verified accounts and share the minimum identity, hospital bill, legacy loan balances and settlement exception information required to review healthcare financing. This is not a loan offer or payment authorization.";
export const OPEN_LOAN_STATES = ["pending", "resubmitted", "offered", "approved", "disbursing", "active", "overdue", "defaulted"];
export function digest(value: string) { return createHash("sha256").update(value).digest("hex"); }
export function makeConsentCode() { return randomBytes(32).toString("base64url"); }
export function opaqueReference(value: unknown): string {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{8,100}$/.test(value)) throw new AppError("Invalid partner reference", 400);
  return value;
}
export function normalizePartnerPhone(value: unknown): string {
  if (typeof value !== "string") throw new AppError("Verified phone required", 400);
  const phone = value.replace(/^0(?=7)/, "+256").replace(/^256/, "+256");
  if (!/^\+2567\d{8}$/.test(phone)) throw new AppError("Verified Uganda mobile number required", 400);
  return phone;
}
export function parseIntake(body: Record<string, unknown>) {
  const partnerRef = opaqueReference(body.partnerRef);
  const billRef = opaqueReference(body.billRef);
  const hospitalRef = opaqueReference(body.hospitalRef);
  const amount = body.amount;
  const installments = body.installments;
  if (typeof amount !== "number" || !Number.isSafeInteger(amount) || amount < 20000 || amount > 2000000) throw new AppError("Healthcare bill amount outside intake range", 400);
  if (typeof installments !== "number" || !Number.isInteger(installments) || installments < 1 || installments > 3) throw new AppError("Invalid preferred repayment period", 400);
  return { partnerRef, billRef, hospitalRef, amount, installments, payloadHash: digest(JSON.stringify([partnerRef,billRef,hospitalRef,amount,installments])) };
}
