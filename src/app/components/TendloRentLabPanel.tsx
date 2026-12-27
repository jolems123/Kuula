import { useEffect, useState } from "react";
import { AdminCard } from "./AdminLayout";
import { env } from "../config/env";
import {
  TendloPilotControls,
  TendloPilotPortfolio,
  TendloProviderFixture,
  type PilotReview,
  type Fixture,
  type Portfolio,
} from "./TendloRentPilotControls";

type Economics = {
  advance: number;
  payment: number;
  scheduled: number;
  capitalCost: number;
  collectionCost: number;
  payoutCost: number;
  operations: number;
  projectedNet: number;
  stressNet: number;
  stressCapitalOutstanding: number;
};
type Assumptions = {
  monthlyRent: number;
  months: number;
  discountBps: number;
  serviceBps: number;
  annualCapitalBps: number;
  collectionBps: number;
  payoutCost: number;
  monthlyOps: number;
  missedMonths: number;
};
type Run = {
  id: string;
  status: string;
  as_of_month: number;
  pilot_required: boolean;
  assumptions: Assumptions;
  economics: Economics;
  advance: string;
};
type Receipt = { id: string; reference: string; expected: string; observed: string | null; status: string };
type Detail = {
  run: Run;
  pilot: PilotReview | null;
  fixtures: Fixture[];
  receipts: Receipt[];
  statement: {
    matched: number;
    remaining: number;
    unapplied: number;
    arrears: number;
    schedule: { month: number; expected: number; matched: number; arrears: number; status: string }[];
  };
};
type Snapshot = { enabled: boolean; budget: { cap: number; reserved: number; available: number }; runs: Run[] };
const money = (v: number | string) => "UGX " + Number(v).toLocaleString("en-UG");
const human = (v: string) => v.replaceAll("_", " ");
const fields = [
  ["monthlyRent", "Monthly rent (UGX)"],
  ["months", "Term (3, 6 or 12 months)"],
  ["discountBps", "Landlord discount (basis points)"],
  ["serviceBps", "Tenant charge (basis points)"],
  ["annualCapitalBps", "Annual capital cost (basis points)"],
  ["collectionBps", "Collection fee (basis points)"],
  ["payoutCost", "Initial payout cost (UGX)"],
  ["monthlyOps", "Monthly operating cost (UGX)"],
  ["missedMonths", "Missed collections (stress months)"],
] as const;
const sample: Record<keyof Assumptions, string> = {
  monthlyRent: "500000",
  months: "12",
  discountBps: "1000",
  serviceBps: "300",
  annualCapitalBps: "1500",
  collectionBps: "300",
  payoutCost: "5000",
  monthlyOps: "10000",
  missedMonths: "1",
};
const inputStyle = {
  width: "100%",
  height: 38,
  border: "1px solid #DCE5EE",
  borderRadius: 8,
  padding: "0 8px",
  boxSizing: "border-box" as const,
};
const buttonStyle = {
  border: "1px solid #DCE5EE",
  borderRadius: 8,
  padding: "8px 12px",
  fontWeight: 600,
  cursor: "pointer",
};
const gridStyle = { display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(175px,1fr))", gap: 12 };

export function TendloRentLabPanel({ token }: { token: string | null | undefined }) {
  const [pilotRequired, setPilotRequired] = useState(true);
  const [portfolio, setPortfolio] = useState<Portfolio | null>(null);
  const [data, D] = useState<Snapshot | null>(null),
    [selected, S] = useState<Detail | null>(null),
    [busy, B] = useState(false),
    [error, E] = useState("");
  const [cap, C] = useState(""),
    [draft, F] = useState(sample),
    [period, P] = useState("0"),
    [reference, R] = useState(""),
    [amount, A] = useState("");
  const [observed, O] = useState<Record<string, string>>({}),
    [reasons, N] = useState<Record<string, string>>({});
  const base = env.API_BASE_URL + "/api/admin/tendlo-rent-lab";
  async function api<T>(path: string, body?: Record<string, unknown>): Promise<T> {
    const res = await fetch(base + path, {
      method: body ? "POST" : "GET",
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: body ? JSON.stringify({ ...body, simulation: true }) : undefined,
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json.error ?? "Simulation request failed");
    return json as T;
  }
  async function load(id?: string) {
    if (!token) return;
    try {
      const info = await api<Snapshot>("");
      D(info);
      setPortfolio(info.enabled ? await api<Portfolio>("/portfolio") : null);
      C(String(info.budget.cap));
      if (id && info.enabled) {
        const detail = await api<Detail>("/runs/" + id);
        S(detail);
        P(String(detail.run.as_of_month));
      }
    } catch (e) {
      E(e instanceof Error ? e.message : "Could not load simulation lab");
    }
  }
  useEffect(() => {
    void load();
  }, [token]);
  async function action(path: string, body: Record<string, unknown>, id?: string) {
    B(true);
    E("");
    try {
      const response = await api<{ id?: string }>(path, body);
      await load(id ?? response.id ?? selected?.run.id);
      return true;
    } catch (e) {
      E(e instanceof Error ? e.message : "Simulation failed");
      return false;
    } finally {
      B(false);
    }
  }
  const numeric = (s: string) => (/^\d+$/.test(s) ? Number(s) : NaN);
  const selectedPath = selected ? "/runs/" + selected.run.id : "";
  const funded = selected?.run.status === "funded_test";
  function transition(actionName: string) {
    if (selected) void action(selectedPath + "/transition", { action: actionName });
  }
  return (
    <AdminCard>
      <h2 style={{ fontSize: 18, fontWeight: 700 }}>Tendlo financing lab</h2>
      <p style={{ fontSize: 13, color: "#475569" }}>
        SIMULATION ONLY. Separate from real lending, funds, customers, wallets and payment rails. No approval, money
        movement or rent obligation is created.
      </p>
      {error && (
        <p role="alert" style={{ color: "#B91C1C" }}>
          {error}
        </p>
      )}
      <button style={buttonStyle} type="button" disabled={busy} onClick={() => void load(selected?.run.id)}>
        Refresh simulation
      </button>
      {data && !data.enabled && (
        <p>
          Lab disabled. An operator must explicitly enable the isolated simulation environment. No funds are at risk.
        </p>
      )}
      {data?.enabled && (
        <>
          <TendloPilotPortfolio data={portfolio} />
          <div style={gridStyle}>
            <p>
              Hypothetical capital budget
              <br />
              <strong>{money(data.budget.cap)}</strong>
            </p>
            <p>
              Reserved in simulation
              <br />
              <strong>{money(data.budget.reserved)}</strong>
            </p>
            <p>
              Available in simulation
              <br />
              <strong>{money(data.budget.available)}</strong>
            </p>
          </div>
          <label>
            Hypothetical capital budget (UGX)
            <input style={inputStyle} inputMode="numeric" value={cap} onChange={(e) => C(e.target.value)} />
          </label>
          <button
            type="button"
            style={buttonStyle}
            disabled={busy || !Number.isFinite(numeric(cap))}
            onClick={() => void action("/budget", { cap: numeric(cap) })}
          >
            Set simulation budget
          </button>
          <h3 style={{ marginTop: 16 }}>Create a hypothetical scenario</h3>
          <p>
            Editable example assumptions; 100 basis points = 1%. They are not accepted rates or a customer quote. Stress
            assumes missed payments at the end of the term.
          </p>
          <div style={gridStyle}>
            {fields.map(([key, label]) => (
              <label key={key}>
                {label}
                <input
                  style={inputStyle}
                  inputMode="numeric"
                  value={draft[key]}
                  onChange={(e) => F({ ...draft, [key]: e.target.value })}
                />
              </label>
            ))}
          </div>
          <label>
            <input type="checkbox" checked={pilotRequired} onChange={(e) => setPilotRequired(e.target.checked)} />{" "}
            Require pilot assessment and sign-off before simulated funding
          </label>
          <button
            style={buttonStyle}
            disabled={busy || Object.values(draft).some((v) => !Number.isFinite(numeric(v)))}
            onClick={() =>
              void action("/runs", {
                pilotRequired,
                assumptions: Object.fromEntries(Object.entries(draft).map(([k, v]) => [k, numeric(v)])),
              })
            }
          >
            Save simulation scenario
          </button>
          <h3>Scenarios</h3>
          {!data.runs.length && <p>No simulation scenarios recorded.</p>}
          {data.runs.map((run) => (
            <button
              style={{
                ...buttonStyle,
                display: "block",
                margin: "6px 0",
                width: "100%",
                textAlign: "left",
                background: selected?.run.id === run.id ? "#EAF7F2" : "white",
              }}
              key={run.id}
              onClick={() => void load(run.id)}
            >
              {human(run.status)} · {money(run.advance)} · {run.assumptions.months} months · {run.id.slice(0, 8)}
            </button>
          ))}
          {selected && (
            <>
              <h3>
                Scenario {selected.run.id.slice(0, 8)} · {human(selected.run.status)}
              </h3>
              <div style={gridStyle}>
                <p>
                  Indicative advance
                  <br />
                  <strong>{money(selected.run.economics.advance)}</strong>
                </p>
                <p>
                  Monthly test collection
                  <br />
                  <strong>{money(selected.run.economics.payment)}</strong>
                </p>
                <p>
                  Capital cost
                  <br />
                  <strong>{money(selected.run.economics.capitalCost)}</strong>
                </p>
                <p>
                  Processing cost
                  <br />
                  <strong>{money(selected.run.economics.collectionCost + selected.run.economics.payoutCost)}</strong>
                </p>
                <p>
                  Operating cost
                  <br />
                  <strong>{money(selected.run.economics.operations)}</strong>
                </p>
                <p>
                  Projected net before tax
                  <br />
                  <strong>{money(selected.run.economics.projectedNet)}</strong>
                </p>
                <p>
                  Stress cash spread
                  <br />
                  <strong>{money(selected.run.economics.stressNet)}</strong>
                </p>
                <p>
                  Stress unrecovered capital
                  <br />
                  <strong>{money(selected.run.economics.stressCapitalOutstanding)}</strong>
                </p>
              </div>
              <TendloPilotControls
                key={selected.run.id}
                pilot={selected.pilot}
                status={selected.run.status}
                path={selectedPath}
                busy={busy}
                action={action}
              />
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                {selected.run.status === "draft" && (
                  <button
                    style={buttonStyle}
                    disabled={
                      busy || Boolean((selected.run.pilot_required || selected.pilot) && !selected.pilot?.checker)
                    }
                    onClick={() => transition("reserve")}
                  >
                    Reserve hypothetical capital (maker)
                  </button>
                )}
                {selected.run.status === "reserved" && (
                  <button style={buttonStyle} disabled={busy} onClick={() => transition("simulate_funding")}>
                    Confirm test funding (different checker)
                  </button>
                )}
                {["draft", "reserved"].includes(selected.run.status) && (
                  <button style={buttonStyle} disabled={busy} onClick={() => transition("cancel")}>
                    Cancel scenario
                  </button>
                )}
                {funded && (
                  <button style={buttonStyle} disabled={busy} onClick={() => transition("complete")}>
                    Complete fully reconciled simulation
                  </button>
                )}
              </div>
              {funded && (
                <>
                  <h3>Repayment rehearsal</h3>
                  <label>
                    Simulated current month
                    <input style={inputStyle} inputMode="numeric" value={period} onChange={(e) => P(e.target.value)} />
                  </label>
                  <button
                    style={buttonStyle}
                    disabled={busy || !Number.isFinite(numeric(period))}
                    onClick={() => void action(selectedPath + "/as-of", { month: numeric(period) })}
                  >
                    Advance test period
                  </button>
                  <div style={gridStyle}>
                    <p>
                      Simulated matched
                      <br />
                      <strong>{money(selected.statement.matched)}</strong>
                    </p>
                    <p>
                      Simulated arrears
                      <br />
                      <strong>{money(selected.statement.arrears)}</strong>
                    </p>
                    <p>
                      Still scheduled
                      <br />
                      <strong>{money(selected.statement.remaining)}</strong>
                    </p>
                    <p>
                      Unapplied test collections
                      <br />
                      <strong>{money(selected.statement.unapplied)}</strong>
                    </p>
                  </div>
                  <div style={{ overflowX: "auto" }}>
                    <table style={{ width: "100%", textAlign: "left", fontSize: 13 }}>
                      <thead>
                        <tr>
                          <th>Month</th>
                          <th>Expected</th>
                          <th>Matched</th>
                          <th>Arrears</th>
                        </tr>
                      </thead>
                      <tbody>
                        {selected.statement.schedule.map((m) => (
                          <tr key={m.month}>
                            <td>{m.month}</td>
                            <td>{money(m.expected)}</td>
                            <td>{money(m.matched)}</td>
                            <td>{money(m.arrears)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div style={gridStyle}>
                    <label>
                      Synthetic collection reference (SIM-…)
                      <input
                        style={inputStyle}
                        value={reference}
                        onChange={(e) => R(e.target.value)}
                        placeholder="SIM-TEST-001"
                      />
                    </label>
                    <label>
                      Synthetic collection amount (UGX)
                      <input
                        style={inputStyle}
                        inputMode="numeric"
                        value={amount}
                        onChange={(e) => A(e.target.value)}
                      />
                    </label>
                  </div>
                  <button
                    style={buttonStyle}
                    disabled={busy || !Number.isFinite(numeric(amount)) || !reference.startsWith("SIM-")}
                    onClick={async () => {
                      if (await action(selectedPath + "/receipts", { reference, amount: numeric(amount) })) {
                        R("");
                        A("");
                      }
                    }}
                  >
                    Record simulated collection (maker)
                  </button>
                </>
              )}
              <h3>Simulated reconciliation</h3>
              {selected.receipts.map((receipt) => (
                <section key={receipt.id} style={{ borderTop: "1px solid #DCE5EE", padding: "12px 0" }}>
                  <strong>
                    {receipt.reference} · {human(receipt.status)}
                  </strong>
                  <p>
                    Expected {money(receipt.expected)} · observed{" "}
                    {receipt.observed === null ? "not checked" : money(receipt.observed)}
                  </p>
                  {funded && selected.pilot?.checker && ["pending", "mismatch"].includes(receipt.status) && (
                    <TendloProviderFixture
                      id={receipt.id}
                      reference={receipt.reference}
                      path={selectedPath}
                      busy={busy}
                      fixtures={selected.fixtures}
                      action={action}
                    />
                  )}
                  {funded && ["pending", "mismatch"].includes(receipt.status) && (
                    <>
                      <label>
                        Observed synthetic amount (UGX)
                        <input
                          style={inputStyle}
                          inputMode="numeric"
                          value={observed[receipt.id] ?? ""}
                          onChange={(e) => O({ ...observed, [receipt.id]: e.target.value })}
                        />
                      </label>
                      <div style={{ display: "flex", gap: 8 }}>
                        <button
                          style={buttonStyle}
                          disabled={busy || !Number.isFinite(numeric(observed[receipt.id] ?? ""))}
                          onClick={() =>
                            void action(selectedPath + "/receipts/" + receipt.id + "/reconcile", {
                              action: "match",
                              observed: numeric(observed[receipt.id]),
                            })
                          }
                        >
                          Match (different checker)
                        </button>
                        <button
                          style={buttonStyle}
                          disabled={busy}
                          onClick={() =>
                            void action(selectedPath + "/receipts/" + receipt.id + "/reconcile", { action: "void" })
                          }
                        >
                          Void unmatched test receipt
                        </button>
                      </div>
                    </>
                  )}
                  {funded && receipt.status === "matched" && (
                    <>
                      <label>
                        Simulation reversal reason
                        <input
                          style={inputStyle}
                          value={reasons[receipt.id] ?? ""}
                          onChange={(e) => N({ ...reasons, [receipt.id]: e.target.value })}
                        />
                      </label>
                      <button
                        style={buttonStyle}
                        disabled={busy || (reasons[receipt.id] ?? "").trim().length < 20}
                        onClick={() =>
                          void action(selectedPath + "/receipts/" + receipt.id + "/reverse", {
                            reason: reasons[receipt.id],
                          })
                        }
                      >
                        Reverse test receipt (no real refund)
                      </button>
                    </>
                  )}
                </section>
              ))}
            </>
          )}
        </>
      )}
    </AdminCard>
  );
}
