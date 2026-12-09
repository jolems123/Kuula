import crypto from "node:crypto";
import { Prisma } from "@prisma/client";
import prisma from "./prisma.js";
import { listMarzPayTransactionsForDay, marzPayLookupConfigured } from "./marzpay.js";

/**
 * Daily comparison of Kuula's MarzPay transactions against MarzPay's own records for
 * one calendar day (UTC). It changes no money and no transaction state: it records
 * every difference for finance to investigate and resolve.
 */
import { compareWithProvider, type ReconciliationComparison } from "./provider-reconciliation-comparison.js";
export { compareWithProvider } from "./provider-reconciliation-comparison.js";
export type { KuulaSideTransaction, ReconciliationException, ReconciliationComparison } from "./provider-reconciliation-comparison.js";

export async function runProviderReconciliation(day: string, triggeredBy: string | null = null): Promise<{ id: string; status: string; summary: ReconciliationComparison["summary"] | null; error?: string }> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new RangeError("day must be YYYY-MM-DD");
  const id = crypto.randomUUID();
  await prisma.$executeRaw(Prisma.sql`
    INSERT INTO provider_reconciliation_runs (id, provider, day, status, triggered_by) VALUES (${id}::uuid, 'marzpay', ${day}::date, 'running', ${triggeredBy}::uuid)
  `);
  try {
    const start = new Date(`${day}T00:00:00.000Z`);
    const end = new Date(start.getTime() + 86_400_000);
    const kuulaRows = await prisma.transaction.findMany({
      where: { provider: "marzpay", createdAt: { gte: start, lt: end }, reference: { not: null } },
      select: { id: true, reference: true, type: true, status: true, amount: true },
    });
    const providerRows = await listMarzPayTransactionsForDay(day);
    const comparison = compareWithProvider(
      kuulaRows.map((row) => ({ id: row.id, reference: row.reference!, type: row.type, status: row.status, amount: Number(row.amount) })),
      providerRows,
    );
    const status = comparison.exceptions.length === 0 ? "matched" : "exceptions";
    await prisma.$executeRaw(Prisma.sql`
      UPDATE provider_reconciliation_runs
      SET status=${status}, summary=${JSON.stringify(comparison.summary)}::jsonb, exceptions=${JSON.stringify(comparison.exceptions)}::jsonb, finished_at=CURRENT_TIMESTAMP
      WHERE id=${id}::uuid
    `);
    return { id, status, summary: comparison.summary };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await prisma.$executeRaw(Prisma.sql`
      UPDATE provider_reconciliation_runs SET status='failed', error=${message}, finished_at=CURRENT_TIMESTAMP WHERE id=${id}::uuid
    `);
    return { id, status: "failed", summary: null, error: message };
  }
}

/** Runs yesterday's reconciliation once, the first time this is called after 01:00 UTC. */
export async function runDailyReconciliationIfDue(now = new Date()): Promise<boolean> {
  if (!marzPayLookupConfigured() || now.getUTCHours() < 1) return false;
  const yesterday = new Date(now.getTime() - 86_400_000).toISOString().slice(0, 10);
  const existing = await prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    SELECT id FROM provider_reconciliation_runs WHERE provider='marzpay' AND day=${yesterday}::date AND status <> 'failed' LIMIT 1
  `);
  if (existing[0]) return false;
  await runProviderReconciliation(yesterday);
  return true;
}
