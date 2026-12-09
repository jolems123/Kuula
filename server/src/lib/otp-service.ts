import type { User } from "@prisma/client";
import prisma from "./prisma.js";
import { AppError } from "../middleware/error-handler.js";
import { generateOtpCode, hashOtp, otpExpiry, otpLockExpiry, OTP_POLICY, verifyOtpHash, type OtpPurpose } from "./otp.js";
import { sendOtpSms, smsConfigured } from "./sms.js";
import { emailConfigured, sendTransactionalEmail } from "./email.js";
import { isStaffRole } from "../middleware/auth.js";

function cooldownSeconds(lastSentAt: Date | null, cooldown: number, now = new Date()): number {
  if (!lastSentAt) return 0;
  const elapsed = now.getTime() - lastSentAt.getTime();
  return Math.max(0, Math.ceil((cooldown * 1000 - elapsed) / 1000));
}

/**
 * Generate a fresh OTP for the user, persist only its keyed hash, and deliver
 * it by SMS. Shared by the auth routes and the staff invitation flow.
 */
export async function issueOtpForUser(user: User, purpose: OtpPurpose): Promise<void> {
  const staffEmail = isStaffRole(user.role) && ["staff_invite", "admin_login", "password_reset"].includes(purpose);
  if (staffEmail ? !emailConfigured() : !smsConfigured()) throw new AppError("Verification delivery is temporarily unavailable", 503);

  const now = new Date();
  if (user.otpLockedUntil && user.otpLockedUntil > now) {
    const seconds = Math.ceil((user.otpLockedUntil.getTime() - now.getTime()) / 1000);
    throw new AppError(`Verification is locked. Try again in ${seconds} seconds.`, 429);
  }

  // Staff sign-in codes can be requested 30 seconds apart.
  // The 5/hour and 10/24h database delivery quotas apply to other OTP purposes.
  const resendCooldown = staffEmail && purpose === "admin_login" ? 30 : OTP_POLICY.resendCooldownSeconds;
  const retryAfter = cooldownSeconds(user.otpLastSentAt, resendCooldown, now);
  if (retryAfter > 0) throw new AppError(`Wait ${retryAfter} seconds before requesting another code.`, 429);
  if (staffEmail ? !user.email : !user.phone) throw new AppError("A verified destination is required for verification", 422);

  const code = generateOtpCode();
  const otpHash = hashOtp(user.id, purpose, code);
  await prisma.user.update({
    where: { id: user.id },
    data: {
      otpHash,
      otpPurpose: purpose,
      otpExpiresAt: otpExpiry(now),
      otpAttempts: 0,
      otpLastSentAt: now,
      otpLockedUntil: null,
    },
  });

  try {
    const result = staffEmail
      ? await sendTransactionalEmail({ to: user.email!, subject: "Kuula staff verification code", text: `Your Kuula staff verification code is ${code}. It expires shortly. Never share this code.` })
      : await sendOtpSms(user.phone!, code, purpose);
    if (!result.accepted) throw new Error(result.detail || "SMS provider rejected the message");
  } catch (error) {
    await prisma.user.updateMany({
      where: { id: user.id, otpHash },
      // A provider failure must not start the resend cooldown. The customer
      // should be able to retry as soon as delivery is available again.
      data: { otpHash: null, otpPurpose: null, otpExpiresAt: null, otpLastSentAt: null },
    });
    console.error(JSON.stringify({
      event: "otp.delivery_failed",
      userId: user.id,
      purpose,
      error: error instanceof Error ? error.message : "Unknown SMS provider error",
    }));
    throw new AppError("Could not send the verification message. Try again later.", 503);
  }
}

/**
 * Checks a submitted code against the user's current OTP, counting failures and
 * locking after the policy limit. Shared by sign-in and loan-agreement acceptance.
 */
export async function assertOtpForUser(user: Pick<User, "id" | "otpHash" | "otpPurpose" | "otpExpiresAt" | "otpAttempts" | "otpLockedUntil">, purpose: OtpPurpose, code: unknown): Promise<void> {
  const supplied = typeof code === "string" ? code.trim() : "";
  if (!/^\d{6}$/.test(supplied)) throw new AppError("Enter the 6-digit code", 400);

  const now = new Date();
  if (user.otpLockedUntil && user.otpLockedUntil > now) {
    const seconds = Math.ceil((user.otpLockedUntil.getTime() - now.getTime()) / 1000);
    throw new AppError(`Too many incorrect codes. Try again in ${seconds} seconds.`, 429);
  }

  if (
    user.otpPurpose !== purpose
    || !user.otpExpiresAt
    || user.otpExpiresAt < now
    || !verifyOtpHash(user.otpHash, user.id, purpose, supplied)
  ) {
    const attempts = (user.otpAttempts || 0) + 1;
    const locked = attempts >= OTP_POLICY.maxAttempts;
    await prisma.user.update({
      where: { id: user.id },
      data: {
        otpAttempts: locked ? 0 : attempts,
        otpLockedUntil: locked ? otpLockExpiry(now) : null,
        ...(locked ? { otpHash: null, otpPurpose: null, otpExpiresAt: null } : {}),
      },
    });
    throw new AppError(locked ? "Too many incorrect codes. Request a new code later." : "Invalid or expired code", locked ? 429 : 401);
  }
}
