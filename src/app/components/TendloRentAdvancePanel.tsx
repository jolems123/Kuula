import { useEffect, useState } from "react";
import { AdminCard } from "./AdminLayout";
import { env } from "../config/env";

type Case = {
  reference: string;
  status: string;
  requested_advance: string | null;
  payload?: {
    monthlyRent: number;
    months: number;
    discountBps: number;
    feeBps: number;
    verifiedMonths: number;
    trackedMonths: number;
  };
  review_note?: string;
};
const money = (value: number | string) => "UGX " + Number(value).toLocaleString("en-UG");

export function TendloRentAdvancePanel({ token }: { token: string | null | undefined }) {
  const [rows, R] = useState<Case[]>([]),
    [error, E] = useState(""),
    [busy, B] = useState(false),
    [notes, N] = useState<Record<string, string>>({});
  const [loaded, L] = useState(false);
  const base = env.API_BASE_URL + "/api/admin/tendlo-rent-advance";
  async function request<T>(path: string, body?: unknown): Promise<T> {
    const response = await fetch(base + path, {
      method: body ? "POST" : "GET",
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    const json = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(json.error ?? "Tendlo intake request failed");
    return json as T;
  }
  async function refresh() {
    if (!token) return;
    E("");
    try {
      const data = await request<{ cases: Case[] }>("");
      R(data.cases);
      L(true);
    } catch (e) {
      E(e instanceof Error ? e.message : "Unable to load Tendlo cases");
    }
  }
  useEffect(() => {
    void refresh();
  }, [token]);
  async function review(reference: string, status: "scope_reviewed" | "not_supported") {
    B(true);
    E("");
    try {
      await request("/" + encodeURIComponent(reference) + "/review", { status, note: notes[reference] });
      await refresh();
    } catch (e) {
      E(e instanceof Error ? e.message : "Review failed");
    } finally {
      B(false);
    }
  }
  return (
    <AdminCard>
      <h2 style={{ fontSize: 18, fontWeight: 700 }}>Tendlo Rent Advance</h2>
      <p style={{ fontSize: 13, color: "#475569" }}>
        Anonymous rent-financing proposals. This is a product-scope assessment, not a loan application, credit decision,
        offer or disbursement. No customer accounts or payment instructions are created.
      </p>
      <button type="button" onClick={() => void refresh()} disabled={busy}>
        Refresh Tendlo queue
      </button>
      {error && (
        <p role="alert" style={{ color: "#B91C1C" }}>
          {error}
        </p>
      )}
      {loaded && !rows.length && <p>No Tendlo proposals received.</p>}
      {rows.map((row) => (
        <section
          key={row.reference}
          style={{ borderTop: "1px solid #DCE5EE", padding: "12px 0", overflowWrap: "anywhere" }}
        >
          <strong>{row.reference}</strong>
          <p>{row.status.replaceAll("_", " ")}</p>
          {row.payload && (
            <>
              <p>
                {money(row.requested_advance ?? 0)} requested · {row.payload.months} months
              </p>
              <p>
                Rent {money(row.payload.monthlyRent)} · landlord discount {row.payload.discountBps / 100}% · proposed
                tenant fee {row.payload.feeBps / 100}%
              </p>
              <p>
                Fully verified rent months: {row.payload.verifiedMonths}/{row.payload.trackedMonths}
              </p>
            </>
          )}
          {row.review_note && <p>Scope note: {row.review_note}</p>}
          {row.status === "received" && (
            <>
              <label style={{ display: "block", fontWeight: 600 }}>
                Scope / regulatory review note
                <textarea
                  value={notes[row.reference] ?? ""}
                  onChange={(e) => N({ ...notes, [row.reference]: e.target.value })}
                  placeholder="Record scope considerations; no personally identifying information"
                  style={{ display: "block", width: "100%", minHeight: 70 }}
                />
              </label>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <button
                  type="button"
                  disabled={busy || (notes[row.reference] ?? "").trim().length < 20}
                  onClick={() => void review(row.reference, "scope_reviewed")}
                >
                  Record scope review (not approval)
                </button>
                <button
                  type="button"
                  disabled={busy || (notes[row.reference] ?? "").trim().length < 20}
                  onClick={() => void review(row.reference, "not_supported")}
                >
                  Mark unsupported
                </button>
              </div>
            </>
          )}
        </section>
      ))}
    </AdminCard>
  );
}
