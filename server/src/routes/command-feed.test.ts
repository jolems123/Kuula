import test, { after, before, beforeEach, describe } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import express from "express";

// The figures are checked against a real PostgreSQL. With NODE_ENV=test and a loopback
// DATABASE_URL (as in CI) this file creates its own database there and drops it afterwards.
const baseUrl = process.env.NODE_ENV === "test" && process.env.DATABASE_URL ? new URL(process.env.DATABASE_URL) : null;
const databaseTests = baseUrl !== null && ["localhost", "127.0.0.1", "[::1]"].includes(baseUrl.hostname);
const skip = databaseTests ? false : "needs NODE_ENV=test and a loopback DATABASE_URL";
const databaseName = `feed_kuula_${process.pid}`;
if (baseUrl && databaseTests) {
  const own = new URL(baseUrl);
  own.pathname = `/${databaseName}`;
  process.env.DATABASE_URL = own.toString();
} else {
  // Nothing listens here, so an accidental query fails instead of reaching a real database.
  process.env.DATABASE_URL = "postgresql://nobody:nobody@127.0.0.1:1/none";
}
process.env.JWT_SECRET ||= "test-only-secret-that-is-long-enough-for-route-tests-123456789";

const { default: router, commandFeed, feedMonths } = await import("./command-feed.js");
const { errorHandler } = await import("../middleware/error-handler.js");
const { default: prisma } = await import("../lib/prisma.js");
const { allocateRepayment, postSettlementJournal } = await import("../lib/ledger.js");
const { PrismaClient } = await import("@prisma/client");

const TOKEN = "f".repeat(64);
const now = new Date("2026-12-15T12:00:00Z");
let base = "";
let address = 0;
const servers: http.Server[] = [];

before(async () => {
  const app = express();
  app.set("trust proxy", 1);
  app.use("/api/command-feed", router);
  app.use(errorHandler);
  const server = http.createServer(app);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/command-feed`;
});
after(async () => {
  for (const server of servers) await new Promise((resolve) => server.close(resolve));
  await prisma.$disconnect();
});
beforeEach(() => {
  process.env.COMMAND_FEED_TOKEN = TOKEN;
  address += 1; // Each test is its own caller for the rate limit.
});

async function get(query = "", token: string | null = TOKEN, method = "GET") {
  const response = await fetch(base + query, { method, headers: { "X-Forwarded-For": `10.0.0.${address}`, ...(token ? { Authorization: `Bearer ${token}` } : {}) } });
  return { status: response.status, headers: response.headers, body: await response.json() as any };
}

describe("command feed access", () => {
  test("is off without a token of 32 characters", async () => {
    for (const value of ["", "f".repeat(31)]) {
      process.env.COMMAND_FEED_TOKEN = value;
      assert.equal((await get("", value || "x")).status, 404);
    }
    delete process.env.COMMAND_FEED_TOKEN;
    assert.equal((await get()).status, 404);
  });

  test("refuses a missing, wrong or query token, and other methods", async () => {
    assert.equal((await get("", null)).status, 401);
    assert.equal((await get("", "e".repeat(64))).status, 401);
    assert.equal((await get(`?token=${TOKEN}`, null)).status, 401);
    assert.equal((await get("", TOKEN, "POST")).status, 404);
  });

  test("refuses a bad since", async () => {
    for (const since of ["2026", "2026-13-01", "2026-02-30", "x", "2026-01-01T00:00:00Z", "2026-01-01&since=2026-02-01"]) {
      assert.equal((await get(`?since=${since}`)).status, 400, since);
    }
  });

  test("limits attempts, including refused ones", async () => {
    for (let index = 0; index < 30; index += 1) assert.equal((await get("", "wrong")).status, 401);
    assert.equal((await get()).status, 429);
  });

  test("months default to 12 back, round down, and stop at 24 back and today", () => {
    assert.deepEqual([feedMonths(undefined, now)[0], feedMonths(undefined, now).length], ["2025-12", 13]);
    assert.deepEqual(feedMonths("2026-11-30", now), ["2026-11", "2026-12"]);
    assert.equal(feedMonths("2020-01-01", now)[0], "2024-12");
    assert.deepEqual(feedMonths("2030-01-01", now), ["2026-12"]);
    assert.equal(feedMonths(undefined, new Date("2026-12-31T21:00:00Z")).at(-1), "2027-01");
  });

  test("a database failure is an error, not an empty list", { skip: databaseTests ? "covered against PostgreSQL below" : false }, async () => {
    const response = await get();
    assert.equal(response.status, 503);
    assert.equal(response.body.records, undefined);
  });
});

describe("command feed figures", { skip }, () => {
  const admin = databaseTests ? new PrismaClient({ datasourceUrl: baseUrl!.toString() }) : null;

  before(async () => {
    await admin!.$executeRawUnsafe(`CREATE DATABASE "${databaseName}"`);
    execFileSync("npx", ["prisma", "migrate", "deploy"], { cwd: fileURLToPath(new URL("../..", import.meta.url)), env: process.env, stdio: "pipe" });
  });
  after(async () => {
    await prisma.$disconnect();
    await admin!.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${databaseName}" WITH (FORCE)`);
    await admin!.$disconnect();
  });
  // Journals are append-only for DELETE; TRUNCATE resets this throwaway database.
  beforeEach(() => prisma.$executeRawUnsafe("TRUNCATE users, journals, journal_entries, transactions, repayments, loan_applications CASCADE"));

  let sequence = 0;
  function customer(at: string, data: { email?: string; phoneVerified?: boolean; role?: string } = {}) {
    sequence += 1;
    return prisma.user.create({ data: { fullName: "Secret Person", phone: `+25670${String(1_000_000 + sequence)}`, phoneVerified: true, createdAt: new Date(at), ...data } });
  }
  async function loan(userId: string, input: { amount: number; interest: number; fee: number; paid?: number; dueDate?: string; status?: string }) {
    const total = BigInt(input.amount + input.interest + input.fee);
    const loanId = `LN-${++sequence}`;
    await prisma.loanApplication.create({ data: { applicantId: userId, applicantName: "Secret Person", amount: BigInt(input.amount), interest: BigInt(input.interest), serviceFee: BigInt(input.fee), total, loanId, status: input.status ?? "active" } });
    await prisma.repayment.create({ data: { userId, loanId, total, amountPaid: BigInt(input.paid ?? 0), dueDate: new Date(input.dueDate ?? "2027-01-31T00:00:00Z") } });
    return { userId, loanId, ...input, total: Number(total) };
  }
  /** Posts a settled transaction through Kuula's own ledger, then dates it. */
  async function settle(userId: string, loanId: string | null, at: string, input: Record<string, unknown> & { type: string; amount: number }) {
    const { amount, allocation, refundSourceAccount, ...data } = input;
    const row = await prisma.transaction.create({ data: { ...data, userId, loanId, amount: BigInt(amount), status: "completed", provider: "marzpay", reference: crypto.randomUUID() } as never });
    await postSettlementJournal(prisma as never, { ...row, allocation, refundSourceAccount } as never);
    await prisma.$executeRawUnsafe("ALTER TABLE journals DISABLE TRIGGER USER");
    await prisma.$executeRawUnsafe("UPDATE journals SET posted_at=$1::timestamp WHERE transaction_id=$2::uuid", at.replace("Z", ""), row.id);
    await prisma.$executeRawUnsafe("ALTER TABLE journals ENABLE TRIGGER USER");
    return row;
  }
  /** A collection of `credit` towards the loan plus a customer payment fee, split by Kuula's own rule. */
  function collect(target: Awaited<ReturnType<typeof loan>>, at: string, credit: number, paidBefore: number, customerFee = 0) {
    return settle(target.userId, target.loanId, at, {
      type: "loan_payment", amount: credit + customerFee, customerFee: BigInt(customerFee), providerFee: BigInt(50),
      allocation: allocateRepayment({ payment: credit, loanInterest: target.interest, loanFees: target.fee, loanTotal: target.total, paidBefore }),
    });
  }
  const revenueOf = (feed: { records: any[] }) => Object.fromEntries(feed.records.filter((row) => row.category === "revenue").map((row) => [row.period, row.amount]));

  test("revenue is interest and fees in collected money, by Kampala month", async () => {
    const user = await customer("2026-08-01T08:00:00Z");
    const target = await loan(user.id, { amount: 100_000, interest: 5_000, fee: 1_000 });
    // Paying the loan out credits fee and discount income in the ledger, but brings in no cash.
    await settle(user.id, target.loanId, "2026-08-02T08:00:00Z", { type: "loan_disbursement_leg", amount: 97_000, customerFee: BigInt(3_000), merchantDiscount: BigInt(2_000) });
    await collect(target, "2026-09-30T20:59:59Z", 4_000, 0, 120); // 23:59 on 30 September
    await collect(target, "2026-10-31T21:30:00Z", 10_000, 4_000, 300); // already November
    await collect(target, "2026-12-01T08:00:00Z", 20_000, 14_000); // principal only
    assert.deepEqual(revenueOf(await commandFeed({ now })), { "2026-09": "4120", "2026-10": "0", "2026-11": "2300", "2026-12": "0" });
    assert.deepEqual(revenueOf(await commandFeed({ now, since: "2026-11-20" })), { "2026-11": "2300", "2026-12": "0" });
  });

  test("held money, its refund, failed payments and seed accounts are not revenue", async () => {
    const user = await customer("2026-12-01T08:00:00Z");
    const target = await loan(user.id, { amount: 10_000, interest: 1_000, fee: 0 });
    await collect(target, "2026-12-02T08:00:00Z", 15_000, 0); // 4,000 too much
    await settle(user.id, null, "2026-12-03T08:00:00Z", { type: "loan_payment", amount: 7_000, allocation: null });
    await settle(user.id, target.loanId, "2026-12-04T08:00:00Z", { type: "customer_refund", amount: 4_000, refundSourceAccount: "UNAPPLIED_CUSTOMER_FUNDS" });
    await prisma.transaction.create({ data: { userId: user.id, loanId: target.loanId, type: "loan_payment", amount: BigInt(9_000), status: "failed", reference: crypto.randomUUID() } });
    const seed = await customer("2026-12-01T08:00:00Z", { email: "demo@kuula.test" });
    await collect(await loan(seed.id, { amount: 50_000, interest: 9_000, fee: 0 }), "2026-12-05T08:00:00Z", 9_000, 0);

    const feed = await commandFeed({ now });
    assert.deepEqual(revenueOf(feed), { "2026-12": "1000" });
    assert.equal(feed.records.find((row) => row.type === "product_metric")?.newCustomers, 1);
    assert.equal(feed.records.find((row) => row.category === "receivables")?.amount, "11000");
  });

  test("a month before any income was booked is absent, not zero", async () => {
    const user = await customer("2026-10-01T08:00:00Z");
    await settle(user.id, null, "2026-10-02T08:00:00Z", { type: "loan_payment", amount: 7_000, allocation: null });
    assert.deepEqual(revenueOf(await commandFeed({ now })), {});
  });

  test("receivables and portfolio KPIs cover the current month only, KPIs on request", async () => {
    const [a, b, c] = [await customer("2026-10-31T22:30:00Z"), await customer("2026-12-01T08:00:00Z"), await customer("2026-12-01T08:00:00Z")];
    await loan(a.id, { amount: 100_000, interest: 5_000, fee: 0, paid: 5_000 });
    await loan(b.id, { amount: 90_000, interest: 10_000, fee: 0, dueDate: "2026-11-01T00:00:00Z" });
    await loan(c.id, { amount: 50_000, interest: 0, fee: 0, paid: 50_000, status: "paid" });
    await loan(c.id, { amount: 70_000, interest: 0, fee: 0, status: "offered" });
    await customer("2026-12-01T08:00:00Z", { phoneVerified: false });
    await customer("2026-12-01T08:00:00Z", { role: "finance" });

    const plain = await commandFeed({ now });
    assert.deepEqual(plain.records.filter((row) => row.category === "receivables").map((row) => [row.period, row.amount]), [["2026-12", "200000"]]);
    assert.ok(plain.records.every((row) => row.type !== "kpi_result"));
    assert.deepEqual(plain.records.filter((row) => row.type === "product_metric").map((row) => [row.period, row.newCustomers]), [["2026-11", 1], ["2026-12", 2]]);

    const kpis = (await commandFeed({ now, kpis: true })).records.filter((row) => row.type === "kpi_result");
    assert.deepEqual(kpis.map((row) => [row.period, row.kpi, row.value]), [["2026-12", "Open loans", "2"], ["2026-12", "Overdue loans", "1"], ["2026-12", "Portfolio at risk over 30 days (%)", "50"]]);
  });

  test("the endpoint returns only totals, and an error when the database fails", async () => {
    assert.deepEqual((await get("?other=1")).body, { records: [] });
    const user = await customer("2026-12-01T08:00:00Z");
    const target = await loan(user.id, { amount: 10_000, interest: 1_000, fee: 0 });
    await collect(target, new Date().toISOString(), 1_000, 0);
    const response = await get("?include=kpis");
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.deepEqual(Object.keys(response.body), ["records"]);
    const text = JSON.stringify(response.body);
    assert.ok(!/Secret|\+?25670|@/.test(text) && !text.includes(user.id) && !text.includes(target.loanId));

    await prisma.$executeRawUnsafe("ALTER TABLE repayments RENAME TO repayments_away");
    try {
      const failed = await get();
      assert.equal(failed.status, 503);
      assert.equal(failed.body.records, undefined);
    } finally {
      await prisma.$executeRawUnsafe("ALTER TABLE repayments_away RENAME TO repayments");
    }
  });
});
