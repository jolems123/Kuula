// Operator-only diagnostic. No mutations, no provider transfers, no secret values.
import { PrismaClient } from "@prisma/client";
import { originationConfig, settlementEnabled } from "../dist/lib/tibapay-facility.js";

const required = [
  "TIBAPAY_PARTNER_TOKEN", "TIBAPAY_INTAKE_TOKEN", "TIBAPAY_REQUEST_SIGNING_SECRET",
  "TIBAPAY_EVENTS_SIGNING_SECRET", "TIBAPAY_EVENTS_ORIGIN", "TIBAPAY_REVIEW_POLICY_VERSION",
  "TIBAPAY_REVIEW_ANNUAL_RATE_BPS", "TIBAPAY_REVIEW_MAX_PRINCIPAL_UGX",
  "TIBAPAY_REVIEW_MAX_EXPOSURE_UGX", "TIBAPAY_REVIEW_MIN_TERM_DAYS",
  "TIBAPAY_AGREEMENT_VERSION", "TIBAPAY_AGREEMENT_APPROVAL_REF",
  "TIBAPAY_OFFER_VALIDITY_HOURS", "TIBAPAY_PORTFOLIO_CAP_UGX",
];
const flags = [
  "TIBAPAY_PARTNER_ENABLED", "TIBAPAY_INTAKE_ENABLED", "TIBAPAY_REVIEW_ENABLED",
  "TIBAPAY_LEGACY_SYNC_ENABLED", "TIBAPAY_PROPOSAL_ENABLED",
  "TIBAPAY_DESTINATION_CHECK_ENABLED", "TIBAPAY_ORIGINATION_ENABLED",
  "TIBAPAY_SETTLEMENT_ENABLED", "TIBAPAY_EVENTS_ENABLED", "TIBAPAY_HOSPITAL_TERMS_ENABLED",
];
let validApprovedPolicy = false;
try { originationConfig(process.env); validApprovedPolicy = true; } catch { /* no raw error or values */ }
const missing = required.filter(key => !process.env[key]?.trim());
console.log(JSON.stringify({
  check: "tibapay_configuration", missing, validApprovedPolicy,
  flags: Object.fromEntries(flags.map(key => [key, process.env[key] === "true" ? "enabled" : "not_enabled"])),
  settlementEligibleByConfig: settlementEnabled(process.env),
  // Configuration alone is not proof of provider or accounting readiness.
}, null, 2));

if (!process.argv.includes("--ledger")) {
  if (missing.length || !validApprovedPolicy) process.exitCode = 1;
} else {
  const prisma = new PrismaClient();
  try {
    const [summary] = await prisma.$transaction(async tx => {
      await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      return tx.$queryRaw`
        SELECT
          (SELECT count(*)::text FROM journals j
           LEFT JOIN LATERAL (
             SELECT count(*) AS lines, sum(CASE direction WHEN 'debit' THEN amount WHEN 'credit' THEN -amount END) AS net,
                    count(*) FILTER (WHERE direction NOT IN ('debit','credit') OR amount <= 0) AS invalid
             FROM journal_entries WHERE journal_id = j.id
           ) e ON true WHERE e.lines < 2 OR e.net IS DISTINCT FROM 0 OR e.invalid > 0) AS unbalanced_journals,
          (SELECT count(*)::text FROM transactions WHERE provider = 'marzpay' AND status = 'completed'
            AND reconciliation_status IS DISTINCT FROM 'matched') AS completed_unmatched,
          (SELECT count(*)::text FROM transactions t WHERE status = 'completed'
            AND merchant_discount > 0 AND merchant_discount IS DISTINCT FROM
              (SELECT sum(e.amount) FROM journals j JOIN journal_entries e ON e.journal_id = j.id
                WHERE j.transaction_id = t.id AND e.account_code = 'HOSPITAL_DISCOUNT_INCOME' AND e.direction = 'credit')) AS discount_posting_mismatches,
          (SELECT count(*)::text FROM transactions t WHERE status = 'completed'
            AND recourse_offset > 0 AND recourse_offset IS DISTINCT FROM
              (SELECT sum(e.amount) FROM journals j JOIN journal_entries e ON e.journal_id = j.id
                WHERE j.transaction_id = t.id AND e.account_code = 'HOSPITAL_RECOURSE_RECEIVABLE' AND e.direction = 'credit')) AS recourse_offset_mismatches
      `;
    }, { timeout: 30000 });
    console.log(JSON.stringify({ check: "ledger_integrity_counts", summary, providerStatementVerified: false }, null, 2));
    if (Object.values(summary).some(value => value !== "0")) process.exitCode = 1;
  } catch {
    console.error(JSON.stringify({ check: "ledger_integrity_counts", ok: false, reason: "database_query_failed" }));
    process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
  if (missing.length || !validApprovedPolicy) process.exitCode = 1;
}
