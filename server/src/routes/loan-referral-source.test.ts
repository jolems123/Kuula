import test from "node:test";
import assert from "node:assert/strict";
import express from "express";

process.env.JWT_SECRET ||= "test-secret-for-loan-referral-regressions-at-least-64-characters-long";
const { default: prisma } = await import("../lib/prisma.js");
const { default: loans } = await import("./loans.js");
const { errorHandler } = await import("../middleware/error-handler.js");
const { generateToken } = await import("../middleware/auth.js");

const USER_ID = "00000000-0000-4000-8000-000000000001";
const SESSION_ID = "00000000-0000-4000-8000-000000000002";

async function withServer(run: (post: (body: unknown) => Promise<{ status: number; body: any }>, calls: { applicationLookups: number }) => Promise<void>) {
  const app = express();
  app.use(express.json());
  app.use("/loans", loans);
  app.use(errorHandler);
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const port = (server.address() as { port: number }).port;
  const originalUserFind = prisma.user.findUnique;
  const originalSessionFind = prisma.authSession.findUnique;
  const originalKycFind = prisma.kycSubmission.findFirst;
  const calls = { applicationLookups: 0 };
  (prisma.user as any).findUnique = async ({ select }: any) => {
    // authenticateToken selects a few columns; the application route loads the full user.
    if (select) return { role: "user", authVersion: 0, deletedAt: null, phoneVerified: true };
    calls.applicationLookups += 1;
    return { id: USER_ID, fullName: "Test Borrower", deletedAt: null, phoneVerified: true, kycVerified: false };
  };
  (prisma.authSession as any).findUnique = async () => ({ userId: USER_ID, revokedAt: null, expiresAt: new Date(Date.now() + 60_000) });
  (prisma.kycSubmission as any).findFirst = async () => null;
  const token = generateToken({ userId: USER_ID, role: "user", authVersion: 0, sessionId: SESSION_ID });
  const post = async (body: unknown) => {
    const response = await fetch(`http://127.0.0.1:${port}/loans/applications`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  };
  try { await run(post, calls); }
  finally {
    (prisma.user as any).findUnique = originalUserFind;
    (prisma.authSession as any).findUnique = originalSessionFind;
    (prisma.kycSubmission as any).findFirst = originalKycFind;
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
}

const baseApplication = { amount: 500_000, termDays: 90, purpose: "Business: Working capital", declaredMonthlyIncome: 1_000_000, declaredMonthlyExpenses: 200_000, existingDebtPayment: 0, business: {} };

test("POST /applications rejects a referral source that is not allowlisted before any application work", async () => {
  await withServer(async (post, calls) => {
    for (const referralSource of ["facebook", "https://evil.example", 123, { partner: "tendlo" }]) {
      const result = await post({ ...baseApplication, referralSource });
      assert.equal(result.status, 400, JSON.stringify(referralSource));
      assert.match(result.body.error, /referral source/i);
    }
    assert.equal(calls.applicationLookups, 0);
  });
});

test("POST /applications accepts an allowlisted or absent referral source and continues to eligibility checks", async () => {
  await withServer(async (post, calls) => {
    for (const referralSource of ["tendlo", "TENDLO", "", undefined, null]) {
      const result = await post({ ...baseApplication, referralSource });
      // The mocked borrower has no approved identity, so the canonical route
      // stops at the identity gate: proof that referral validation passed.
      assert.equal(result.status, 403, JSON.stringify(referralSource));
      assert.match(result.body.error, /identity documents/i);
    }
    assert.equal(calls.applicationLookups, 5);
  });
});
