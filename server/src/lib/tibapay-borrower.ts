import { Prisma } from "@prisma/client";
import { AppError } from "../middleware/error-handler.js";
import { CONSENT_VERSION, normalizePartnerPhone } from "./tibapay-intake.js";

type Tx = Prisma.TransactionClient;

/** Serializes every partner action for one borrower. */
export async function lockUser(tx: Tx, userId: string): Promise<void> {
  await tx.$queryRaw(Prisma.sql`SELECT id FROM users WHERE id = ${userId}::uuid FOR UPDATE`);
}

/** A borrower is eligible only with a verified phone, verified KYC and a customer role. */
export async function verifiedBorrower(tx: Tx, userId: string) {
  const user = await tx.user.findUnique({ where: { id: userId }, select: { id: true, phone: true, fullName: true, phoneVerified: true, kycVerified: true, deletedAt: true, role: true } });
  const kyc = await tx.kycSubmission.findFirst({ where: { userId }, orderBy: { version: "desc" }, select: { status: true } });
  if (!user || user.deletedAt || !user.phoneVerified || !user.kycVerified || !["customer", "user"].includes(user.role) || kyc?.status !== "verified") {
    throw new AppError("Verified borrower account required", 403);
  }
  return user;
}

/**
 * Resolves the Kuula borrower behind a TibaPay request: an unrevoked link under the
 * current consent version, verified identity, and the same verified phone on both sides.
 * Locks the borrower row first, then re-reads the link so revocation cannot race.
 */
export async function linkedBorrower(tx: Tx, partnerRef: string, phoneInput: unknown) {
  const phone = normalizePartnerPhone(phoneInput);
  const initial = await tx.tibaPayBorrowerLink.findUnique({ where: { partnerRef } });
  if (!initial) throw new AppError("Verified account link required", 403);
  await lockUser(tx, initial.userId);
  const link = await tx.tibaPayBorrowerLink.findUnique({ where: { partnerRef } });
  if (!link || link.revokedAt || link.consentVersion !== CONSENT_VERSION) throw new AppError("Current verified account link required", 403);
  const user = await verifiedBorrower(tx, link.userId);
  if (normalizePartnerPhone(user.phone) !== phone) throw new AppError("Verified account mismatch", 403);
  return user;
}
