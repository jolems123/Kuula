// Synthetic rehearsal only. No actual applicant, KYC file, approval or payment instrument.
import { createHash } from "node:crypto";
import { intIn, labEconomics, labStatement, MAX_LAB_AMOUNT, type LabInputs } from "./tendlo-rent-lab.js";

export const checks = [
  "product_scope",
  "legal_contracts",
  "pricing_disclosure",
  "data_protection",
  "landlord_destination",
  "funding_source",
  "provider_contract",
  "hardship_and_complaints",
] as const;
export type Check = (typeof checks)[number];
export const evidenceCode = (v: unknown): v is string => typeof v === "string" && /^SIM-[A-Z0-9-]{6,64}$/.test(v);
function exact(v: unknown, fields: readonly string[]): Record<string, unknown> {
  if (!v || typeof v !== "object" || Array.isArray(v)) throw Error("Expected synthetic structured data");
  const p = v as Record<string, unknown>;
  if (Object.keys(p).length !== fields.length || !Object.keys(p).every((k) => fields.includes(k)))
    throw Error("Unexpected or missing fields");
  return p;
}
const whole = (v: unknown, max = MAX_LAB_AMOUNT): number => {
  if (!intIn(v, 0, max)) throw Error("Enter a non-negative whole UGX or permitted basis-point value");
  return v;
};
export function buildPilot(raw: unknown, assumptions: LabInputs) {
  const p = exact(raw, [
    "income",
    "essentials",
    "existingDebt",
    "buffer",
    "maxRentBps",
    "minResidual",
    "tendloShareBps",
    "evidence",
  ]);
  const income = whole(p.income),
    essentials = whole(p.essentials),
    debt = whole(p.existingDebt);
  const buffer = whole(p.buffer),
    maxRentBps = whole(p.maxRentBps, 10000);
  const minResidual = whole(p.minResidual),
    tendloShareBps = whole(p.tendloShareBps, 10000);
  if (!income || !maxRentBps) throw Error("Enter positive income and an explicit hypothetical policy cap");
  const refs = exact(p.evidence, checks);
  const evidence = Object.fromEntries(
    checks.map((k) => {
      const ref = refs[k];
      if (!evidenceCode(ref)) throw Error("Every check needs a synthetic SIM- evidence reference");
      return [k, ref];
    }),
  );
  if (new Set(Object.values(evidence)).size !== checks.length) throw Error("Use a separate reference for every check");
  const economics = labEconomics(assumptions);
  const residual = income - essentials - debt - buffer - economics.payment;
  const ratioBps = Math.ceil((economics.payment * 10000) / income);
  const reasons = [
    ...(ratioBps > maxRentBps ? ["payment_above_test_cap"] : []),
    ...(residual < minResidual ? ["insufficient_test_residual"] : []),
    ...(economics.projectedNet <= 0 ? ["nonpositive_projected_net"] : []),
  ];
  // Hypothetical split of positive net only. Loss allocation and tax still need agreement.
  const distributable = Math.max(0, economics.projectedNet);
  const tendlo = Math.floor((distributable * tendloShareBps) / 10000);
  const snapshot = {
    version: "pilot-rehearsal-v1",
    mode: "simulation_only",
    income,
    essentials,
    existingDebt: debt,
    buffer,
    maxRentBps,
    minResidual,
    tendloShareBps,
    evidence,
    ratioBps,
    residual,
    reasons,
    outcome: reasons.length ? "test_hold" : "test_policy_pass",
    economics,
    hypotheticalSplit: { tendlo, kuula: distributable - tendlo, loss: Math.min(0, economics.projectedNet) },
    notice: "Synthetic inputs, no underwriting decision, no binding offer or money movement.",
  };
  return { snapshot, hash: createHash("sha256").update(JSON.stringify(snapshot)).digest("hex") };
}

export function parseProviderFixture(raw: unknown, reference: string, expected: number) {
  const p = exact(raw, ["eventId", "reference", "currency", "status", "amount"]);
  if (
    !evidenceCode(p.eventId) ||
    p.reference !== reference ||
    p.currency !== "UGX" ||
    (p.status !== "success" && p.status !== "failed" && p.status !== "pending")
  )
    throw Error("Invalid synthetic provider fixture");
  const amount = whole(p.amount);
  const payload = { eventId: p.eventId, reference, currency: "UGX", status: p.status, amount };
  return {
    ...payload,
    result: p.status !== "success" ? "not_settled" : amount === expected ? "test_match" : "test_mismatch",
    hash: createHash("sha256").update(JSON.stringify(payload)).digest("hex"),
  };
}

export type PortfolioRow = {
  status: string;
  monthlyPayment: number;
  months: number;
  matched: number;
  asOf: number;
  advance: number;
};
export function portfolioSummary(rows: PortfolioRow[]) {
  const out = {
    scenarios: rows.length,
    draft: 0,
    reserved: 0,
    funded: 0,
    completed: 0,
    cancelled: 0,
    reservedCapital: 0,
    fundedOriginalCapital: 0,
    due: 0,
    collected: 0,
    arrears: 0,
    outstanding: 0,
    unapplied: 0,
    delinquent: 0,
    atRiskScheduled: 0,
  };
  for (const r of rows) {
    if (r.status === "draft") out.draft++;
    else if (r.status === "reserved") {
      out.reserved++;
      out.reservedCapital += r.advance;
    } else if (r.status === "cancelled") out.cancelled++;
    else if (r.status === "completed_test") out.completed++;
    else if (r.status === "funded_test") {
      out.funded++;
      out.fundedOriginalCapital += r.advance;
    }
    if (r.status !== "funded_test" && r.status !== "completed_test") continue;
    const s = labStatement(r.monthlyPayment, r.months, r.matched, r.asOf);
    out.due += r.monthlyPayment * r.asOf;
    out.collected += Math.min(s.matched, r.monthlyPayment * r.months);
    out.arrears += s.arrears;
    out.outstanding += s.remaining;
    out.unapplied += s.unapplied;
    if (r.status === "funded_test" && s.arrears > 0) {
      out.delinquent++;
      out.atRiskScheduled += s.remaining;
    }
  }
  return {
    ...out,
    delinquencyBps: out.funded ? Math.round((out.delinquent * 10000) / out.funded) : null,
    mode: "simulation_only",
    notice: "Scheduled receivables at risk, not a principal PAR or actual default rate.",
  };
}
