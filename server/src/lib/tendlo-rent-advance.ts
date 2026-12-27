// Private partner protocol. Only pseudonymous intake references and monetary
// proposals are accepted; this is not a consumer credit product or loan API.
import { createHash, createHmac, timingSafeEqual } from "node:crypto";

export const VERSION = "rent-advance-intake-v1";
export const STATUSES = ["received", "scope_reviewed", "not_supported", "withdrawn"] as const;
export type Status = (typeof STATUSES)[number];
export type ReferenceAction = { action: "status" | "withdraw"; reference: string };
export type Submission = {
  action: "submit";
  reference: string;
  version: typeof VERSION;
  monthlyRent: number;
  months: number;
  discountBps: number;
  feeBps: number;
  trackedMonths: number;
  verifiedMonths: number;
};
export type Intake = Submission | ReferenceAction;
const keys = [
  "action",
  "reference",
  "version",
  "monthlyRent",
  "months",
  "discountBps",
  "feeBps",
  "trackedMonths",
  "verifiedMonths",
];
const integer = (value: unknown, min: number, max: number): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= min && value <= max;

export function parseIntake(value: unknown): Intake {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid intake");
  const input = value as Record<string, unknown>;
  if (
    typeof input.reference !== "string" ||
    !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(input.reference)
  )
    throw new Error("Invalid case reference");
  if (input.action === "status" || input.action === "withdraw") {
    if (Object.keys(input).length !== 2 || !Object.keys(input).every((k) => ["action", "reference"].includes(k)))
      throw new Error("Unexpected fields");
    return { action: input.action, reference: input.reference };
  }
  if (
    input.action !== "submit" ||
    Object.keys(input).length !== keys.length ||
    !Object.keys(input).every((k) => keys.includes(k)) ||
    input.version !== VERSION ||
    !integer(input.monthlyRent, 1, 10_000_000) ||
    !integer(input.months, 3, 12) ||
    ![3, 6, 12].includes(input.months) ||
    !integer(input.discountBps, 0, 2000) ||
    !integer(input.feeBps, 0, 1000) ||
    !integer(input.trackedMonths, 0, 12) ||
    !integer(input.verifiedMonths, 0, input.trackedMonths)
  )
    throw new Error("Invalid rent advance proposal");
  return {
    action: "submit",
    reference: input.reference,
    version: VERSION,
    monthlyRent: input.monthlyRent,
    months: input.months,
    discountBps: input.discountBps,
    feeBps: input.feeBps,
    trackedMonths: input.trackedMonths,
    verifiedMonths: input.verifiedMonths,
  };
}

export function verifyPartnerSignature(
  secret: string,
  timestamp: string,
  signature: string,
  body: Buffer,
  now = Date.now(),
): boolean {
  if (
    secret.length < 32 ||
    !/^\d{13}$/.test(timestamp) ||
    Math.abs(now - Number(timestamp)) > 300_000 ||
    !/^[a-f0-9]{64}$/.test(signature) ||
    body.length > 4096
  )
    return false;
  const expected = createHmac("sha256", secret)
    .update("tendlo-rent-advance:v1:" + timestamp + ":")
    .update(body)
    .digest();
  return timingSafeEqual(expected, Buffer.from(signature, "hex"));
}

export function intakeHash(input: Submission): string {
  // parseIntake returns keys in canonical order.
  return createHash("sha256")
    .update(JSON.stringify(parseIntake(input)))
    .digest("hex");
}

export function requestedAdvance(input: Submission): number {
  const gross = input.monthlyRent * input.months;
  return gross - Math.round((gross * input.discountBps) / 10000);
}

export function nextReviewStatus(current: Status, target: unknown): Status | null {
  // A product-scope assessment ONLY; no approved, disbursed or active states.
  return current === "received" && (target === "scope_reviewed" || target === "not_supported") ? target : null;
}
