import { Prisma } from "@prisma/client";
import prisma from "./prisma.js";
import { deleteAvatar } from "./customer-avatar-storage.js";
import { deleteFieldEvidence } from "./field-evidence-storage.js";
import { isStaffRole } from "../middleware/auth.js";

/**
 * Closes an account and erases what Kuula has no duty to keep.
 *
 * Always erased for customers: sign-in secrets, contact and profile details, profile photo,
 * notifications and unsent application drafts with their photos. Identity and loan records
 * stay only when the customer verified their identity or applied for credit, because lending
 * and anti-money-laundering rules require them. Otherwise the name, phone, NIN and date of
 * birth go too, and the phone number can be registered again.
 *
 * The caller has already refused accounts with open applications, payouts or repayments.
 */
export async function deleteAccount(userId: string): Promise<void> {
  const now = new Date();
  const storageKeys = await prisma.$transaction(async (tx) => {
    const user = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { role: true } });
    const customer = !isStaffRole(user.role);
    const close = {
      deletedAt: now,
      authVersion: { increment: 1 },
      otpHash: null,
      otpPurpose: null,
      otpExpiresAt: null,
      otpAttempts: 0,
      otpLockedUntil: null,
    };
    await tx.authSession.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: now } });
    if (!customer) {
      // Staff records belong to the employer's audit trail and a Super Admin can restore them.
      await tx.user.update({ where: { id: userId }, data: close });
      return { avatars: [], evidence: [] };
    }

    const [applications, identityChecks, transactions, partnerRequests, healthIntakes, healthLinks] = await Promise.all([
      tx.loanApplication.count({ where: { applicantId: userId } }),
      tx.kycSubmission.count({ where: { userId } }),
      tx.transaction.count({ where: { userId } }),
      tx.partnerFinancingRequest.count({ where: { userId } }),
      tx.tibaPayHealthcareIntake.count({ where: { userId } }),
      tx.tibaPayBorrowerLink.count({ where: { userId } }),
    ]);
    const mustKeepIdentity = applications + identityChecks + transactions + partnerRequests + healthIntakes + healthLinks > 0;

    await tx.notification.deleteMany({ where: { userId } });
    await tx.$executeRaw(Prisma.sql`DELETE FROM notification_preferences WHERE user_id=${userId}::uuid`);
    await tx.$executeRaw(Prisma.sql`DELETE FROM push_devices WHERE user_id=${userId}::uuid`);
    const photos = await tx.$queryRaw<{ storage_key: string }[]>(Prisma.sql`DELETE FROM loan_application_draft_photos WHERE applicant_id=${userId}::uuid RETURNING storage_key`);
    await tx.$executeRaw(Prisma.sql`DELETE FROM loan_application_drafts WHERE applicant_id=${userId}::uuid`);
    const avatars = await tx.$queryRaw<{ storage_key: string }[]>(Prisma.sql`DELETE FROM customer_profile_photos WHERE user_id=${userId}::uuid RETURNING storage_key`);
    await tx.user.update({
      where: { id: userId },
      data: {
        ...close,
        pinHash: null,
        passwordHash: null,
        email: null,
        district: "",
        occupation: "",
        physicalAddress: "",
        referralSource: null,
        ...(mustKeepIdentity ? {} : { fullName: "Deleted customer", phone: null, nationalId: null, dateOfBirth: null }),
      },
    });
    return { avatars: avatars.map((row) => row.storage_key), evidence: photos.map((row) => row.storage_key) };
  });
  // Files go after the commit, so a failed delete can never leave a live account without them.
  await Promise.all([
    ...storageKeys.avatars.map((key) => deleteAvatar(key).catch(() => console.warn("Deleted account: profile photo cleanup pending"))),
    ...storageKeys.evidence.map((key) => deleteFieldEvidence(key).catch(() => console.warn("Deleted account: draft photo cleanup pending"))),
  ]);
}
