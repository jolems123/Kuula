import crypto from "node:crypto";
import { Router, Request, Response, NextFunction } from "express";
import rateLimit from "express-rate-limit";
import prisma from "../lib/prisma.js";
import { AppError } from "../middleware/error-handler.js";
import { summarizePortfolio } from "../lib/portfolio.js";
import { bookedLoans } from "./admin.js";

/**
 * GET /api/command-feed: read-only monthly totals for the group's management platform,
 * behind its own token. Only totals leave here: no person, loan or partner.
 */
const PRODUCT = "Kuula App";
const CURRENCY = "UGX"; // The only currency Kuula settles, in whole shillings.
const MIN_TOKEN_LENGTH = 32;
const KAMPALA_OFFSET_MS = 3 * 3_600_000; // Uganda has no daylight saving.
const REVENUE_BASIS = "Loan interest, loan fees and payment fees, cash collected. Principal excluded.";
const RECEIVABLES_BASIS = "Unpaid loan balances: principal plus agreed interest and fees, including amounts not yet due.";

interface MonthValue { month: string; value: string }
type FeedRecord = Record<string, string | number>;

/** This month and the `count - 1` before it in Kampala, oldest first, as YYYY-MM. */
function monthKeys(count: number, now: Date): string[] {
  const local = new Date(now.getTime() + KAMPALA_OFFSET_MS);
  return Array.from({ length: count }, (_, index) =>
    new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth() - (count - 1 - index), 1)).toISOString().slice(0, 7));
}

/** Months to report. `since` is a checked YYYY-MM-DD; the default is 12 months back and the limit 24. */
export function feedMonths(since: string | undefined, now = new Date()): string[] {
  const window = monthKeys(25, now);
  const from = since ? since.slice(0, 7) : window[12];
  return window.filter((month) => month >= from || month === window[24]);
}

/** One value per reported month from the first month that has a row, with 0 where nothing happened. */
function series(rows: MonthValue[], months: string[]): MonthValue[] {
  const byMonth = new Map(rows.map((row) => [row.month, row.value]));
  const first = [...byMonth.keys()].sort()[0];
  return first ? months.filter((month) => month >= first).map((month) => ({ month, value: byMonth.get(month) ?? "0" })) : [];
}

/**
 * Income inside confirmed repayments, as the settlement journal split it. The same accounts
 * are also credited when a loan is paid out, but no cash comes in then, so only collections
 * count. Customer refunds pay back unapplied money and never touch these accounts.
 */
function revenueByMonth(): Promise<MonthValue[]> {
  return prisma.$queryRaw<MonthValue[]>`
    SELECT to_char(j.posted_at AT TIME ZONE 'UTC' AT TIME ZONE 'Africa/Kampala', 'YYYY-MM') AS month,
           SUM(CASE WHEN e.direction='credit' THEN e.amount ELSE -e.amount END)::text AS value
    FROM journal_entries e
    JOIN journals j ON j.id=e.journal_id
    JOIN transactions t ON t.id=j.transaction_id
    JOIN users u ON u.id=t.user_id
    WHERE e.account_code IN ('INTEREST_INCOME','LOAN_FEE_INCOME','PAYMENT_FEE_INCOME')
      AND t.type='loan_payment' AND t.status='completed' AND COALESCE(u.email,'') NOT LIKE '%.test'
    GROUP BY 1`;
}

/** Customers who registered and verified their phone; without that they cannot sign in. */
function newCustomersByMonth(): Promise<MonthValue[]> {
  return prisma.$queryRaw<MonthValue[]>`
    SELECT to_char(created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Africa/Kampala', 'YYYY-MM') AS month, COUNT(*)::text AS value
    FROM users WHERE role IN ('user','customer') AND phone_verified AND COALESCE(email,'') NOT LIKE '%.test'
    GROUP BY 1`;
}

/** Any failed query rejects the whole feed, so a gap is never mistaken for zero. */
export async function commandFeed(options: { since?: string; kpis?: boolean; now?: Date } = {}): Promise<{ records: FeedRecord[] }> {
  const now = options.now ?? new Date();
  const months = feedMonths(options.since, now);
  const current = months[months.length - 1];
  const [revenue, customers, booked] = await Promise.all([revenueByMonth(), newCustomersByMonth(), bookedLoans(true)]);

  const line = { type: "financial_line", currency: CURRENCY, product: PRODUCT };
  const records: FeedRecord[] = series(revenue, months).map(({ month, value }) => (
    { ...line, id: `${month}-revenue-${CURRENCY}`, period: month, category: "revenue", amount: value, description: REVENUE_BASIS }));
  for (const { month, value } of series(customers, months)) {
    records.push({ type: "product_metric", id: `${month}-metrics`, period: month, product: PRODUCT, currency: CURRENCY, newCustomers: Number(value) });
  }
  if (booked.length > 0) {
    const portfolio = summarizePortfolio(booked, now);
    records.push({ ...line, id: `${current}-receivables-${CURRENCY}`, period: current, category: "receivables", amount: String(portfolio.outstanding), description: RECEIVABLES_BASIS });
    if (options.kpis) {
      const kpi = (id: string, name: string, value: number) => records.push({ type: "kpi_result", id: `${current}-${id}`, period: current, kpi: name, value: String(value) });
      kpi("open-loans", "Open loans", portfolio.openLoans);
      kpi("overdue-loans", "Overdue loans", portfolio.overdueLoans);
      const par30 = portfolio.par.find((bucket) => bucket.days === 30);
      // A share of nothing is unknown, not zero.
      if (par30 && portfolio.outstanding > 0) kpi("par-30", "Portfolio at risk over 30 days (%)", par30.pct);
    }
  }
  return { records };
}

const configuredToken = () => process.env.COMMAND_FEED_TOKEN?.trim() || "";
const digest = (value: string) => crypto.createHash("sha256").update(value).digest();

function parseSince(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  const date = typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00Z`) : null;
  if (!date || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) throw new AppError("since must be a date (YYYY-MM-DD)", 400);
  return value as string;
}

const router = Router();

router.use((req: Request, res: Response, next: NextFunction) => {
  res.setHeader("Cache-Control", "no-store");
  // Off until a long enough token is set.
  if (configuredToken().length < MIN_TOKEN_LENGTH || req.method !== "GET") throw new AppError("Not found", 404);
  next();
});
// Counts every attempt, including refused ones.
router.use(rateLimit({ windowMs: 10 * 60 * 1000, max: 30, standardHeaders: true, legacyHeaders: false, message: { error: "Too many requests" } }));

router.get("/", async (req: Request, res: Response) => {
  const supplied = /^Bearer (\S+)$/i.exec(req.get("authorization") || "")?.[1] || "";
  if (!crypto.timingSafeEqual(digest(supplied), digest(configuredToken()))) throw new AppError("Unauthorized", 401);
  const since = parseSince(req.query.since);
  const kpis = String(req.query.include || "").split(",").includes("kpis");
  let feed;
  try {
    feed = await commandFeed({ since, kpis });
  } catch (error) {
    console.error(JSON.stringify({ event: "command_feed.failed", requestId: req.requestId ?? null, name: error instanceof Error ? error.name : "unknown" }));
    throw new AppError("The feed is temporarily unavailable", 503);
  }
  res.json(feed);
});

export default router;
