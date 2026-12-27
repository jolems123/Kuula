import { useState } from "react";

type Action = (path: string, body: Record<string, unknown>) => Promise<boolean>;
export type PilotReview = {
  snapshot_hash: string;
  checker: string | null;
  snapshot: {
    outcome: string;
    reasons: string[];
    ratioBps: number;
    residual: number;
    hypotheticalSplit: { tendlo: number; kuula: number; loss: number };
  };
};
export type Fixture = {
  event_id: string;
  receipt_id: string;
  payload: { result: string; status: string; amount: number };
};
export type Portfolio = {
  scenarios: number;
  funded: number;
  completed: number;
  reservedCapital: number;
  fundedOriginalCapital: number;
  due: number;
  collected: number;
  arrears: number;
  outstanding: number;
  unapplied: number;
  delinquent: number;
  atRiskScheduled: number;
  delinquencyBps: number | null;
};
const money = (n: number) => "UGX " + n.toLocaleString("en-UG");
const input = {
  width: "100%",
  height: 38,
  border: "1px solid #DCE5EE",
  borderRadius: 8,
  padding: "0 8px",
  boxSizing: "border-box" as const,
};
const button = {
  border: "1px solid #DCE5EE",
  borderRadius: 8,
  padding: "8px 12px",
  fontWeight: 600,
  cursor: "pointer",
};
const grid = { display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(175px,1fr))", gap: 12 };
const fields = [
  ["income", "Synthetic monthly income"],
  ["essentials", "Essential expenses"],
  ["existingDebt", "Other monthly repayments"],
  ["buffer", "Monthly contingency buffer"],
  ["maxRentBps", "Hypothetical payment-to-income cap (bps)"],
  ["minResidual", "Minimum residual (UGX)"],
  ["tendloShareBps", "Hypothetical Tendlo share of positive net (bps)"],
] as const;
const evidenceKeys = [
  ["product_scope", "Product scope"],
  ["legal_contracts", "Legal contracts"],
  ["pricing_disclosure", "Pricing disclosure"],
  ["data_protection", "Data protection"],
  ["landlord_destination", "Landlord destination"],
  ["funding_source", "Funding source"],
  ["provider_contract", "Provider contract"],
  ["hardship_and_complaints", "Hardship and complaints"],
] as const;
const synthetic = (v: string) => /^SIM-[A-Z0-9-]{6,64}$/.test(v);
const whole = (v: string) => /^\d+$/.test(v) && Number.isSafeInteger(Number(v));
export function TendloPilotPortfolio({ data }: { data: Portfolio | null }) {
  if (!data) return null;
  const metrics: [string, string | number][] = [
    ["Active funded tests", data.funded],
    ["Completed tests", data.completed],
    ["Reserved capital", money(data.reservedCapital)],
    ["Funded original capital", money(data.fundedOriginalCapital)],
    ["Scheduled due", money(data.due)],
    ["Matched against schedule", money(data.collected)],
    ["Arrears", money(data.arrears)],
    ["Scheduled balance", money(data.outstanding)],
    ["Unapplied receipts", money(data.unapplied)],
    ["Delinquent tests", data.delinquent],
    ["Scheduled balance at risk", money(data.atRiskScheduled)],
    ["Delinquent scenario rate", data.delinquencyBps === null ? "N/A" : (data.delinquencyBps / 100).toFixed(2) + "%"],
  ];
  return (
    <section>
      <h3>Simulation portfolio and risk</h3>
      <p>All test scenarios; not a real loan portfolio, principal-at-risk or default rate.</p>
      <div style={grid}>
        {metrics.map(([label, value]) => (
          <p key={label}>
            {label}
            <br />
            <strong>{value}</strong>
          </p>
        ))}
      </div>
    </section>
  );
}
export function TendloPilotControls({
  pilot,
  status,
  path,
  busy,
  action,
}: {
  pilot: PilotReview | null;
  status: string;
  path: string;
  busy: boolean;
  action: Action;
}) {
  const [values, V] = useState<Record<string, string>>({}),
    [evidence, E] = useState<Record<string, string>>({});
  const valid =
    fields.every(([k]) => whole(values[k] ?? "")) && evidenceKeys.every(([k]) => synthetic(evidence[k] ?? ""));
  return (
    <section style={{ borderTop: "1px solid #DCE5EE", paddingTop: 12, marginTop: 12 }}>
      <h3>Controlled pilot rehearsal</h3>
      <p>
        Use fictional income, explicit policy assumptions and unique SIM- references. No personal data, signed
        agreement, evidence upload, real KYC, credit approval or capital is created. Live product remains disabled.
      </p>
      {!pilot && status === "draft" && (
        <>
          <div style={grid}>
            {fields.map(([k, label]) => (
              <label key={k}>
                {label}
                <input
                  style={input}
                  inputMode="numeric"
                  value={values[k] ?? ""}
                  onChange={(e) => V({ ...values, [k]: e.target.value })}
                />
              </label>
            ))}
          </div>
          <div style={grid}>
            {evidenceKeys.map(([k, label]) => (
              <label key={k}>
                {label} (synthetic reference)
                <input
                  style={input}
                  placeholder="SIM-…"
                  value={evidence[k] ?? ""}
                  onChange={(e) => E({ ...evidence, [k]: e.target.value })}
                />
              </label>
            ))}
          </div>
          <button
            type="button"
            style={button}
            disabled={busy || !valid}
            onClick={() =>
              void action(path + "/pilot", {
                inputs: { ...Object.fromEntries(fields.map(([k]) => [k, Number(values[k])])), evidence },
              })
            }
          >
            Freeze pilot test snapshot (maker)
          </button>
        </>
      )}
      {pilot && (
        <>
          <p>
            <strong>{pilot.snapshot.outcome === "test_policy_pass" ? "Test policy passed" : "Test hold"}</strong> ·{" "}
            {pilot.checker ? "Independently checked" : "Awaiting independent checker"}
          </p>
          {pilot.snapshot.reasons.length > 0 && (
            <ul>
              {pilot.snapshot.reasons.map((r) => (
                <li key={r}>{r.replaceAll("_", " ")}</li>
              ))}
            </ul>
          )}
          <div style={grid}>
            <p>
              Payment-to-income
              <br />
              <strong>{(pilot.snapshot.ratioBps / 100).toFixed(2)}%</strong>
            </p>
            <p>
              Residual after payment
              <br />
              <strong>{money(pilot.snapshot.residual)}</strong>
            </p>
            <p>
              Tendlo hypothetical share
              <br />
              <strong>{money(pilot.snapshot.hypotheticalSplit.tendlo)}</strong>
            </p>
            <p>
              Kuula hypothetical share
              <br />
              <strong>{money(pilot.snapshot.hypotheticalSplit.kuula)}</strong>
            </p>
            <p>
              Unallocated projected loss
              <br />
              <strong>{money(pilot.snapshot.hypotheticalSplit.loss)}</strong>
            </p>
          </div>
          <p style={{ overflowWrap: "anywhere" }}>Frozen snapshot: {pilot.snapshot_hash}</p>
          {status === "draft" && !pilot.checker && pilot.snapshot.outcome === "test_policy_pass" && (
            <button
              type="button"
              style={button}
              disabled={busy}
              onClick={() => void action(path + "/pilot/signoff", { hash: pilot.snapshot_hash })}
            >
              Check exact snapshot (different operator)
            </button>
          )}
          {pilot.snapshot.outcome === "test_hold" && (
            <p>Create a fresh scenario to amend the inputs. This frozen test cannot reserve capital.</p>
          )}
        </>
      )}
    </section>
  );
}
export function TendloProviderFixture({
  id,
  reference,
  path,
  busy,
  fixtures,
  action,
}: {
  id: string;
  reference: string;
  path: string;
  busy: boolean;
  fixtures: Fixture[];
  action: Action;
}) {
  const [eventId, E] = useState(""),
    [amount, A] = useState(""),
    [status, S] = useState("pending");
  return (
    <section>
      <h4>Manual synthetic provider fixture</h4>
      <p>
        Not a live webhook, bank confirmation or payment instruction. A separate operator enters a fictional provider
        result.
      </p>
      <div style={grid}>
        <label>
          Synthetic event ID
          <input style={input} value={eventId} onChange={(e) => E(e.target.value)} placeholder="SIM-…" />
        </label>
        <label>
          Observed UGX
          <input style={input} inputMode="numeric" value={amount} onChange={(e) => A(e.target.value)} />
        </label>
        <label>
          Test result
          <select style={input} value={status} onChange={(e) => S(e.target.value)}>
            <option value="pending">Pending</option>
            <option value="failed">Failed</option>
            <option value="success">Success</option>
          </select>
        </label>
      </div>
      <button
        type="button"
        style={button}
        disabled={busy || !synthetic(eventId) || !whole(amount)}
        onClick={async () => {
          if (
            await action(path + "/receipts/" + id + "/provider-fixture", {
              fixture: { eventId, reference, currency: "UGX", status, amount: Number(amount) },
            })
          ) {
            E("");
            A("");
          }
        }}
      >
        Record provider fixture (checker)
      </button>
      {fixtures
        .filter((f) => f.receipt_id === id)
        .map((f) => (
          <p key={f.event_id}>
            {f.event_id} · {f.payload.result.replaceAll("_", " ")} · {money(f.payload.amount)}
          </p>
        ))}
    </section>
  );
}
