import { useEffect, useState } from "react";
import { env } from "../config/env";

type Terms = { id: string; hospitalRef: string; version: number; discountBps: number; recourseDays: number; termsHash: string; state: string; proposedAt: string; acceptedAt: string | null; signerName: string | null; approvalRef: string };
type Claim = { id: string; hospitalRef: string; intakeId: string; billRef: string | null; reason: string; amount: number; recoveredAmount: number; state: string; evidenceRef: string; rationale: string; openedAt: string; responseNote: string | null; resolutionNote: string | null };
const REASONS = [["fraudulent_bill", "Fraudulent bill"], ["inflated_bill", "Inflated bill"], ["service_not_delivered", "Service not delivered"], ["duplicate_bill", "Duplicate bill"]] as const;
const field = { width: "100%", padding: 8, border: "1px solid #CBD5E1", borderRadius: 8, boxSizing: "border-box" } as const;
const button = { border: 0, borderRadius: 8, background: "#1768B5", color: "white", padding: "10px 14px", fontWeight: 700, cursor: "pointer" } as const;
const grid = { display: "grid", gap: 8, gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))" } as const;
const money = (n: number) => "UGX " + Math.round(n).toLocaleString("en-UG");

async function request<T>(token: string, path: string, body?: unknown): Promise<T> {
  const response = await fetch(env.API_BASE_URL + "/api/admin/tibapay/hospitals" + path, { method: body === undefined ? "GET" : "POST", headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body), cache: "no-store" });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || "Request failed (" + response.status + ")");
  return result as T;
}

/** Hospital commercial terms (discount, limited recourse) and recourse claims. */
export function TibaPayHospitalTermsPanel({ token }: { token: string }) {
  const [terms, setTerms] = useState<Terms[]>([]);
  const [claims, setClaims] = useState<Claim[]>([]);
  const [unavailable, setUnavailable] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [proposal, setProposal] = useState({ hospitalRef: "", discountPercent: "", recourseDays: "", approvalRef: "", rationale: "" });
  const [claim, setClaim] = useState({ intakeId: "", reason: "service_not_delivered", amount: "", evidenceRef: "", rationale: "" });
  const [decision, setDecision] = useState<Record<string, string>>({});

  async function load() {
    try { const result = await request<{ terms: Terms[]; claims: Claim[] }>(token, "/"); setTerms(result.terms); setClaims(result.claims); setUnavailable(false); }
    catch (e) { const m = e instanceof Error ? e.message : ""; if (/unavailable|404/.test(m)) setUnavailable(true); else setError(m || "Unavailable"); }
  }
  useEffect(() => { void load(); }, [token]);

  async function run(path: string, body: unknown, done: string) {
    if (busy) return;
    setBusy(true); setError(""); setNotice("");
    try { await request(token, path, body); setNotice(done); await load(); }
    catch (e) { setError(e instanceof Error ? e.message : "Request failed"); }
    finally { setBusy(false); }
  }

  if (unavailable) return <section style={{ padding: 12, border: "1px solid #CBD5E1", borderRadius: 10 }}><strong>Hospital partner terms</strong><p style={{ margin: "6px 0 0", color: "#56657A", fontSize: 13 }}>Hospital discount and recourse terms are not enabled.</p></section>;
  const bps = Math.round(Number(proposal.discountPercent) * 100);
  const proposalValid = /^[A-Za-z0-9_-]{8,100}$/.test(proposal.hospitalRef) && proposal.discountPercent !== "" && bps >= 0 && bps <= 2000 && Number.isInteger(Number(proposal.recourseDays)) && Number(proposal.recourseDays) >= 1 && Number(proposal.recourseDays) <= 180 && proposal.approvalRef.length >= 6 && proposal.rationale.trim().length >= 20;
  const claimValid = /^[0-9a-f-]{36}$/i.test(claim.intakeId) && Number(claim.amount) > 0 && claim.evidenceRef.length >= 8 && claim.rationale.trim().length >= 20;

  return <section style={{ display: "grid", gap: 14 }}>
    <strong style={{ fontSize: 16 }}>Hospital partner terms and recourse</strong>
    {error && <p role="alert" style={{ color: "#991B1B", margin: 0 }}>{error}</p>}
    {notice && <p style={{ color: "#065F46", margin: 0 }}>{notice}</p>}

    <details><summary style={{ cursor: "pointer", fontWeight: 700 }}>Propose terms to a hospital</summary>
      <div style={{ ...grid, marginTop: 8 }}>
        <label style={{ fontSize: 13 }}>Hospital reference<input style={field} value={proposal.hospitalRef} onChange={(e) => setProposal({ ...proposal, hospitalRef: e.target.value.trim() })} /></label>
        <label style={{ fontSize: 13 }}>Discount (%)<input style={field} inputMode="decimal" value={proposal.discountPercent} onChange={(e) => setProposal({ ...proposal, discountPercent: e.target.value })} /></label>
        <label style={{ fontSize: 13 }}>Recourse window (days)<input style={field} inputMode="numeric" value={proposal.recourseDays} onChange={(e) => setProposal({ ...proposal, recourseDays: e.target.value.replace(/\D/g, "") })} /></label>
        <label style={{ fontSize: 13 }}>Commercial approval reference<input style={field} value={proposal.approvalRef} onChange={(e) => setProposal({ ...proposal, approvalRef: e.target.value.trim() })} /></label>
      </div>
      <label style={{ fontSize: 13, display: "block", marginTop: 8 }}>Rationale<textarea style={{ ...field, minHeight: 60 }} value={proposal.rationale} onChange={(e) => setProposal({ ...proposal, rationale: e.target.value })} /></label>
      <button type="button" style={{ ...button, marginTop: 8 }} disabled={busy || !proposalValid} onClick={() => void run("/" + proposal.hospitalRef + "/terms", { discountBps: bps, recourseDays: Number(proposal.recourseDays), approvalRef: proposal.approvalRef, rationale: proposal.rationale }, "Terms proposed. The hospital administrator signs them in TibaPay.")}>Propose terms</button>
    </details>

    <div style={{ display: "grid", gap: 6 }}>
      {terms.length === 0 && <p style={{ margin: 0, color: "#56657A", fontSize: 13 }}>No hospital terms yet.</p>}
      {terms.map((t) => <div key={t.id} style={{ border: "1px solid #E2E8F0", borderRadius: 10, padding: 10, fontSize: 13, overflowWrap: "anywhere" }}>
        <strong>{t.hospitalRef} · v{t.version} · {t.state}</strong>
        <div>Discount {(t.discountBps / 100).toFixed(2)}% · recourse {t.recourseDays} days · approval {t.approvalRef}</div>
        <div>{t.acceptedAt ? "Signed by " + t.signerName + " on " + new Date(t.acceptedAt).toLocaleString("en-UG", { dateStyle: "medium", timeStyle: "short" }) : "Proposed " + new Date(t.proposedAt).toLocaleString("en-UG", { dateStyle: "medium", timeStyle: "short" })}</div>
        {t.state === "proposed" && <button type="button" style={{ ...button, background: "#475569", marginTop: 6 }} disabled={busy} onClick={() => { const reason = window.prompt("Why are these terms being withdrawn? (20+ characters)"); if (reason) void run("/terms/" + t.id + "/withdraw", { reason }, "Terms withdrawn."); }}>Withdraw</button>}
      </div>)}
    </div>

    <details><summary style={{ cursor: "pointer", fontWeight: 700 }}>Open a recourse claim</summary>
      <div style={{ ...grid, marginTop: 8 }}>
        <label style={{ fontSize: 13 }}>Facility (intake) ID<input style={field} value={claim.intakeId} onChange={(e) => setClaim({ ...claim, intakeId: e.target.value.trim() })} /></label>
        <label style={{ fontSize: 13 }}>Reason<select style={field} value={claim.reason} onChange={(e) => setClaim({ ...claim, reason: e.target.value })}>{REASONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
        <label style={{ fontSize: 13 }}>Amount (UGX)<input style={field} inputMode="numeric" value={claim.amount} onChange={(e) => setClaim({ ...claim, amount: e.target.value.replace(/\D/g, "") })} /></label>
        <label style={{ fontSize: 13 }}>Evidence reference<input style={field} value={claim.evidenceRef} onChange={(e) => setClaim({ ...claim, evidenceRef: e.target.value.trim() })} /></label>
      </div>
      <label style={{ fontSize: 13, display: "block", marginTop: 8 }}>Explanation for the hospital<textarea style={{ ...field, minHeight: 60 }} value={claim.rationale} onChange={(e) => setClaim({ ...claim, rationale: e.target.value })} /></label>
      <button type="button" style={{ ...button, marginTop: 8 }} disabled={busy || !claimValid} onClick={() => void run("/recourse", { ...claim, amount: Number(claim.amount) }, "Claim opened. The hospital will accept or dispute it in TibaPay.")}>Open claim</button>
    </details>

    <div style={{ display: "grid", gap: 6 }}>
      {claims.map((c) => <div key={c.id} style={{ border: "1px solid #E2E8F0", borderRadius: 10, padding: 10, fontSize: 13, overflowWrap: "anywhere" }}>
        <strong>{money(c.amount)} · {c.reason.replaceAll("_", " ")} · {c.state}</strong>
        <div>Hospital {c.hospitalRef} · bill {c.billRef ?? "—"} · recovered {money(c.recoveredAmount)}</div>
        <div>Evidence {c.evidenceRef} · opened {new Date(c.openedAt).toLocaleString("en-UG", { dateStyle: "medium", timeStyle: "short" })}</div>
        {c.responseNote && <div>Hospital: {c.responseNote}</div>}
        {c.resolutionNote && <div>Resolution: {c.resolutionNote}</div>}
        {["open", "disputed"].includes(c.state) && <div style={{ display: "grid", gap: 6, marginTop: 6 }}>
          <textarea style={{ ...field, minHeight: 50 }} placeholder="Reason (20+ characters)" value={decision[c.id] || ""} onChange={(e) => setDecision({ ...decision, [c.id]: e.target.value })} />
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
            {c.state === "disputed" && <button type="button" style={button} disabled={busy || (decision[c.id] || "").trim().length < 20} onClick={() => void run("/recourse/" + c.id + "/uphold", { reason: decision[c.id] }, "Claim upheld; it will be deducted from the hospital's next payouts.")}>Uphold (second officer)</button>}
            <button type="button" style={{ ...button, background: "#475569" }} disabled={busy || (decision[c.id] || "").trim().length < 20} onClick={() => void run("/recourse/" + c.id + "/withdraw", { reason: decision[c.id] }, "Claim withdrawn.")}>Withdraw claim</button>
          </div>
        </div>}
      </div>)}
    </div>
  </section>;
}
