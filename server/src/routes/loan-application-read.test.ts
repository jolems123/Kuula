import test from "node:test";
import assert from "node:assert/strict";
import express from "express";

process.env.JWT_SECRET ||= "test-secret-for-loan-read-regressions-at-least-64-characters-long-0000";
const { default: prisma } = await import("../lib/prisma.js");
const { default: readRoutes } = await import("./loan-application-read-routes.js");
const { errorHandler } = await import("../middleware/error-handler.js");
const { generateToken } = await import("../middleware/auth.js");

const USER_ID = "00000000-0000-4000-8000-000000000001";
const SESSION_ID = "00000000-0000-4000-8000-000000000002";

const application = (status: string) => ({
  id: "00000000-0000-4000-8000-000000000003", agreementNumber: "KUL-1", applicantId: USER_ID, applicantName: "Test Borrower",
  loanId: "loan-1", amount: 200000n, purpose: "Business: Stock", termDays: 60, channel: "MTN MoMo", status,
  total: 203059n, apr: 0.09, interest: 2959n, serviceFee: 100n, createdAt: new Date(),
  agreementAcceptance: status === "offered" ? null : { acceptedAt: new Date("2026-01-02T00:00:00Z") },
});

async function readAs(status: string) {
  const app = express();
  app.use("/loans", readRoutes);
  app.use(errorHandler);
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const originals = [prisma.user.findUnique, prisma.authSession.findUnique, prisma.loanApplication.findMany, prisma.$queryRaw] as const;
  (prisma.user as any).findUnique = async () => ({ role: "user", authVersion: 0, deletedAt: null, phoneVerified: true });
  (prisma.authSession as any).findUnique = async () => ({ userId: USER_ID, revokedAt: null, expiresAt: new Date(Date.now() + 60_000) });
  (prisma.loanApplication as any).findMany = async () => [application(status)];
  (prisma as any).$queryRaw = async () => [];
  try {
    const token = generateToken({ userId: USER_ID, role: "user", authVersion: 0, sessionId: SESSION_ID });
    const { port } = server.address() as { port: number };
    const response = await fetch(`http://127.0.0.1:${port}/loans/applications`, { headers: { authorization: `Bearer ${token}` } });
    assert.equal(response.status, 200);
    return ((await response.json()) as any).applications[0];
  } finally {
    [(prisma.user as any).findUnique, (prisma.authSession as any).findUnique, (prisma.loanApplication as any).findMany, (prisma as any).$queryRaw] = originals;
    await new Promise(resolve => server.close(resolve));
  }
}

test("an offer carries every figure the loan agreement states, and they add up", async () => {
  const offer = await readAs("offered");
  assert.equal(offer.serviceFee, 100);
  assert.equal(offer.amount + offer.interest + offer.serviceFee, offer.total);
});

test("repayments can be matched to their facility", async () => {
  const active = await readAs("active");
  assert.equal(active.loanId, "loan-1");
  assert.equal(active.agreementAcceptedAt, "2026-01-02T00:00:00.000Z");
});

test("a submission-time estimate is never shown as offered pricing", async () => {
  const pending = await readAs("pending");
  for (const field of ["total", "apr", "interest", "serviceFee"]) assert.equal(pending[field], null, field);
});
