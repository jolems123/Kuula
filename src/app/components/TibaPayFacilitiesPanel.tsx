import { useEffect, useState } from "react";
import { env } from "../config/env";

type Installment = { installment: number; dueDate: string | null; amount: number; paid: number; outstanding: number; status: string };
type Snapshot = {
  state: string; principal: number; total: number; paid: number; outstanding: number; overdueAmount: number; daysPastDue: number;
  agreementNumber: string | null; installments: Installment[]; payments: Array<{ reference: string; amount: number; receipt: string | null; confirmedAt: string | null }>;
  settlement: { status: string; settledAmount: number; settledAt: string | null; receiptNumber: string | null; providerReference: string | null; destination: string };
};
type Facility = {
  intakeId: string; billRef: string; hospitalRef: string; state: string; principal: number; total: number; offeredAt: string; acceptedAt: string | null; settledAt: string | null;
  reservation: { state: string; amount: number; reservedBy: string; reservedAt: string } | null; snapshot: Snapshot | null;
};
type Portfolio = {
  asOf: string; policyVersion: string; settlementEnabled: boolean;
  byState: Array<{ state: string; count: number; principal: number }>;
  capital: { portfolioCap: number; healthcareExposure: number; capRemaining: number; walletAvailable: number | null; committedOutflows: number; freeLiquidity: number | null; reservations: Array<{ state: string; count: number; amount: number }> };
  performance: { outstanding: number; collected: number; overdue: number; portfolioAtRisk1: number; portfolioAtRisk30: number };
  exceptions: { undeliveredEvents: number; payoutsNeedingAttention: number; paymentsNeedingReconciliation: number };
};
type HistoryRow = { action: string; actorId: string | null; createdAt: string };

const STATES = ["", "offered", "accepted", "reserved", "disbursing", "active", "closed", "cancelled", "expired"];
const money = (n: number | null | undefined) => n === null || n === undefined ? "Unavailable" : "UGX " + Math.round(n).toLocaleString("en-UG");
const pct = (n: number) => (n * 100).toFixed(1) + "%";
const field = { width: "100%", padding: 8, border: "1px solid #CBD5E1", borderRadius: 8, boxSizing: "border-box" } as const;
const button = { border: 0, borderRadius: 8, background: "#1768B5", color: "white", padding: "10px 14px", fontWeight: 700, cursor: "pointer" } as const;
const grid = { display: "grid", gap: 10, gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))" } as const;
const tile = { border: "1px solid #E2E8F0", borderRadius: 10, padding: 12, background: "#F8FAFC", minWidth: 0 } as const;

async function request<T>(token: string, path: string, body?: unknown): Promise<T> {
  const response = await fetch(env.API_BASE_URL + "/api/admin/tibapay/facilities" + path, {
    method: body === undefined ? "GET" : "POST",
    headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: "no-store",
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || "Request failed (" + response.status + ")");
  return result as T;
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: "warn" | "bad" }) {
  return <div style={tile}><div style={{ fontSize: 12, color: "#56657A" }}>{label}</div><div style={{ fontWeight: 800, fontSize: 18, color: tone === "bad" ? "#991B1B" : tone === "warn" ? "#92400E" : "#0F172A", overflowWrap: "anywhere" }}>{value}</div></div>;
}

/**
 * Kuula's healthcare financing desk. Every figure comes from Kuula's own loan,
 * disbursement and repayment records; actions enforce segregation of duties server-side.
 */
export function TibaPayFacilitiesPanel({ token }: { token: string }) {
  const [portfolio, setPortfolio] = useState<Portfolio | null>(null);
  const [facilities, setFacilities] = useState<Facility[]>([]);
  const [state, setState] = useState("");
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [history, setHistory] = useState<HistoryRow[]>([]);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [unavailable, setUnavailable] = useState(false);

  async function load() {
    setError("");
    try {
      const query = new URLSearchParams({ ...(state ? { state } : {}), ...(search.trim() ? { q: search.trim() } : {}) }).toString();
      const [p, list] = await Promise.all([request<Portfolio>(token, "/portfolio"), request<{ facilities: Facility[] }>(token, "/" + (query ? "?" + query : ""))]);
      setPortfolio(p); setFacilities(list.facilities); setUnavailable(false);
    } catch (e) {
      const message = e instanceof Error ? e.message : "Unavailable";
      if (/not activated|404/.test(message)) setUnavailable(true); else setError(message);
    }
  }
  useEffect(() => { void load(); }, [token, state]);

  async function toggle(id: string) {
    if (open === id) { setOpen(null); return; }
    setOpen(id); setNote(""); setNotice(""); setHistory([]);
    try { setHistory((await request<{ history: HistoryRow[] }>(token, "/" + id)).history); } catch { setHistory([]); }
  }

  async function act(id: string, action: "reserve" | "release" | "cancel") {
    if (busy || note.trim().length < 20) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const result = await request<{ message?: string }>(token, "/" + id + "/" + action, action === "cancel" ? { reason: note.trim() } : { note: note.trim() });
      setNotice(result.message || (action === "reserve" ? "Capital reserved. A different finance officer must release the payout." : action === "release" ? "Payout released." : "Facility cancelled."));
      setNote("");
      await load();
      setHistory((await request<{ history: HistoryRow[] }>(token, "/" + id)).history);
    } catch (e) { setError(e instanceof Error ? e.message : "Request failed"); }
    finally { setBusy(false); }
  }

  if (unavailable) {
    return <section style={{ padding: 12, border: "1px solid #CBD5E1", borderRadius: 10 }}><strong>Healthcare financing desk</strong><p style={{ margin: "6px 0 0", color: "#56657A", fontSize: 13 }}>Binding healthcare financing is not activated. Approved policy, agreement and capital settings must be configured before offers can be issued.</p></section>;
  }

  return <section style={{ display: "grid", gap: 14 }}>
    <div style={{ display: "flex", flexWrap: "wrap", gap: 8, justifyContent: "space-between", alignItems: "baseline" }}>
      <strong style={{ fontSize: 16 }}>Healthcare financing desk</strong>
      <span style={{ fontSize: 12, color: "#56657A" }}>{portfolio ? "Policy " + portfolio.policyVersion + " · as of " + new Date(portfolio.asOf).toLocaleString("en-UG", { dateStyle: "medium", timeStyle: "short" }) : "Loading"} · Hospital settlement {portfolio?.settlementEnabled ? "enabled" : "disabled"}</span>
    </div>
    {error && <p role="alert" style={{ color: "#991B1B", margin: 0 }}>{error}</p>}
    {portfolio && <>
      <div style={grid}>
        <Stat label="Outstanding balance" value={money(portfolio.performance.outstanding)} />
        <Stat label="Collected to date" value={money(portfolio.performance.collected)} />
        <Stat label="Overdue" value={money(portfolio.performance.overdue)} tone={portfolio.performance.overdue > 0 ? "warn" : undefined} />
        <Stat label="Portfolio at risk (1+ days)" value={pct(portfolio.performance.portfolioAtRisk1)} tone={portfolio.performance.portfolioAtRisk1 > 0.05 ? "bad" : undefined} />
        <Stat label="Portfolio at risk (30+ days)" value={pct(portfolio.performance.portfolioAtRisk30)} tone={portfolio.performance.portfolioAtRisk30 > 0 ? "bad" : undefined} />
      </div>
      <div style={grid}>
        <Stat label="Approved portfolio limit" value={money(portfolio.capital.portfolioCap)} />
        <Stat label="Healthcare exposure" value={money(portfolio.capital.healthcareExposure)} />
        <Stat label="Limit remaining" value={money(portfolio.capital.capRemaining)} />
        <Stat label="MarzPay wallet available" value={money(portfolio.capital.walletAvailable)} tone={portfolio.capital.walletAvailable === null ? "warn" : undefined} />
        <Stat label="Committed payouts (all products)" value={money(portfolio.capital.committedOutflows)} />
        <Stat label="Free liquidity" value={money(portfolio.capital.freeLiquidity)} tone={(portfolio.capital.freeLiquidity ?? 0) < 0 ? "bad" : undefined} />
      </div>
      <div style={grid}>
        {portfolio.capital.reservations.map((row) => <Stat key={row.state} label={"Capital " + row.state + " (" + row.count + ")"} value={money(row.amount)} />)}
        {portfolio.byState.map((row) => <Stat key={row.state} label={row.state.replaceAll("_", " ") + " (" + row.count + ")"} value={money(row.principal)} />)}
      </div>
      <div style={grid}>
        <Stat label="Events awaiting TibaPay" value={String(portfolio.exceptions.undeliveredEvents)} tone={portfolio.exceptions.undeliveredEvents ? "warn" : undefined} />
        <Stat label="Payouts needing attention" value={String(portfolio.exceptions.payoutsNeedingAttention)} tone={portfolio.exceptions.payoutsNeedingAttention ? "bad" : undefined} />
        <Stat label="Payments to reconcile" value={String(portfolio.exceptions.paymentsNeedingReconciliation)} tone={portfolio.exceptions.paymentsNeedingReconciliation ? "warn" : undefined} />
      </div>
    </>}
    <div style={{ display: "grid", gap: 8, gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))" }}>
      <label style={{ fontSize: 13 }}>State<select style={field} value={state} onChange={(e) => setState(e.target.value)}>{STATES.map((s) => <option key={s} value={s}>{s ? s : "All states"}</option>)}</select></label>
      <label style={{ fontSize: 13 }}>Bill or hospital reference<input style={field} value={search} onChange={(e) => setSearch(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") void load(); }} /></label>
      <button type="button" style={{ ...button, alignSelf: "end" }} onClick={() => void load()}>Search</button>
    </div>
    {facilities.length === 0 && <p style={{ margin: 0, color: "#56657A", fontSize: 13 }}>No healthcare facilities match.</p>}
    {facilities.map((item) => <article key={item.intakeId} style={{ border: "1px solid #E2E8F0", borderRadius: 10, padding: 12, overflowWrap: "anywhere" }}>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, justifyContent: "space-between" }}>
        <strong>{money(item.principal)} · {item.state}</strong>
        <span style={{ fontSize: 12, color: "#56657A" }}>{item.snapshot?.agreementNumber ?? ""}</span>
      </div>
      <div style={{ fontSize: 13, color: "#334155" }}>Bill {item.billRef} · Hospital {item.hospitalRef}</div>
      {item.snapshot && <div style={{ fontSize: 13 }}>Settlement: {item.snapshot.settlement.status.replaceAll("_", " ")} · Outstanding {money(item.snapshot.outstanding)}{item.snapshot.overdueAmount > 0 ? " · Overdue " + money(item.snapshot.overdueAmount) + " (" + item.snapshot.daysPastDue + " days)" : ""}</div>}
      <button type="button" style={{ ...button, background: "#E2E8F0", color: "#334155", marginTop: 8 }} onClick={() => void toggle(item.intakeId)}>{open === item.intakeId ? "Close" : "Open"}</button>
      {open === item.intakeId && <div style={{ display: "grid", gap: 10, marginTop: 10 }}>
        {item.snapshot && <div style={{ display: "grid", gap: 4, fontSize: 13 }}>
          <div>Total repayable {money(item.total)} · Paid {money(item.snapshot.paid)}</div>
          <div>Hospital account {item.snapshot.settlement.destination}{item.snapshot.settlement.receiptNumber ? " · Receipt " + item.snapshot.settlement.receiptNumber : ""}{item.snapshot.settlement.providerReference ? " · Provider ref " + item.snapshot.settlement.providerReference : ""}</div>
          {item.snapshot.installments.map((row) => <div key={row.installment}>Installment {row.installment}: {money(row.amount)} · {row.dueDate ? new Date(row.dueDate).toLocaleDateString("en-UG", { dateStyle: "medium" }) : "starts after hospital payment"} · {row.status.replaceAll("_", " ")}</div>)}
          {item.snapshot.payments.map((p) => <div key={p.reference}>Payment {money(p.amount)} · {p.receipt ?? "no receipt"} · {p.confirmedAt ? new Date(p.confirmedAt).toLocaleString("en-UG", { dateStyle: "medium", timeStyle: "short" }) : ""}</div>)}
        </div>}
        {item.reservation && <div style={{ fontSize: 13 }}>Capital {item.reservation.state} · {money(item.reservation.amount)} · by {item.reservation.reservedBy} on {new Date(item.reservation.reservedAt).toLocaleString("en-UG", { dateStyle: "medium", timeStyle: "short" })}</div>}
        {["accepted", "reserved", "offered", "disbursing"].includes(item.state) && <>
          <label style={{ fontSize: 13 }}>{item.state === "accepted" ? "Liquidity evidence" : item.state === "reserved" ? "Release verification note" : "Cancellation reason"} (at least 20 characters)
            <textarea style={{ ...field, minHeight: 70 }} value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} />
          </label>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            {item.state === "accepted" && <button type="button" style={button} disabled={busy || note.trim().length < 20} onClick={() => void act(item.intakeId, "reserve")}>Reserve verified capital</button>}
            {item.state === "reserved" && <button type="button" style={button} disabled={busy || note.trim().length < 20 || !portfolio?.settlementEnabled} onClick={() => void act(item.intakeId, "release")}>Release hospital payout</button>}
            <button type="button" style={{ ...button, background: "#991B1B" }} disabled={busy || note.trim().length < 20} onClick={() => { if (window.confirm("Cancel this facility? Only possible when the hospital was not paid.")) void act(item.intakeId, "cancel"); }}>Cancel facility</button>
          </div>
          <p style={{ margin: 0, fontSize: 12, color: "#56657A" }}>Reservation and release need two different finance officers who took no part in the credit decision. A payout whose provider outcome is unknown cannot be cancelled or resent.</p>
        </>}
        {notice && <p style={{ margin: 0, color: "#065F46", fontSize: 13 }}>{notice}</p>}
        {history.length > 0 && <details><summary style={{ cursor: "pointer", fontSize: 13 }}>Audit history ({history.length})</summary><div style={{ display: "grid", gap: 2, fontSize: 12, marginTop: 6 }}>{history.map((row, index) => <div key={index}>{new Date(row.createdAt).toLocaleString("en-UG", { dateStyle: "medium", timeStyle: "short" })} · {row.action}{row.actorId ? " · " + row.actorId : ""}</div>)}</div></details>}
      </div>}
    </article>)}
  </section>;
}
