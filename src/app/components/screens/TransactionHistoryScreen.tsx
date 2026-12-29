import { UiText, uiText, uiLocale } from "../../../i18n/ui-text";
import { ArrowLeft, ArrowUpRight, ArrowDownLeft, Search, Download } from "lucide-react";
import { useState, useEffect } from "react";
import { BottomNav } from "../BottomNav";
import { useAppContext } from "../../context/AppContext";
import { api } from "../../api/client";
import { setSelectedTransaction } from "../../lib/selection";
import { downloadTransactionStatement } from "../../lib/statement";
import { ExportToolbar } from "../ExportToolbar";

interface Props { onNavigate: (s: string) => void; }
function ugx(n: number) { return "UGX " + n.toLocaleString("en-UG"); }

type Filter = "all" | "loans" | "payments";

interface TxnItem {
  id: string;
  label: string;
  sub: string;
  amount: number;
  type: "in" | "out";
  date: string;
  category: Filter;
  rawType: string;
  status: string;
  reference: string;
  createdAtISO: string;
}

const TYPE_CATEGORY: Record<string, Filter> = {
  loan_disbursement: "loans",
  loan_disbursement_leg: "loans",
  loan_payment: "payments",
};

const TYPE_LABEL: Record<string, string> = {
  loan_disbursement: "Loan Disbursed",
  loan_disbursement_leg: "Loan Disbursed",
  loan_payment: "Loan Repayment",
  customer_refund: "Refund to you",
};

function mapTxn(r: Record<string, unknown>): TxnItem {
  const txnType = String(r.type ?? "");
  const amount = Number(r.amount ?? 0);
  const isIn = txnType === "loan_disbursement" || txnType === "loan_disbursement_leg" || txnType === "customer_refund";
  const reference = String(r.reference ?? r.loanId ?? "");
  // The full reference is on the detail screen; a UUID here only crowds out the date and status.
  const shortReference = reference.length > 18 ? `${reference.slice(0, 8)}…${reference.slice(-4)}` : reference;
  const createdAt = String(r.createdAt ?? "");
  const createdDate = new Date(createdAt);
  return {
    id: String(r.id),
    label: TYPE_LABEL[txnType] ?? txnType,
    sub: shortReference,
    amount,
    type: isIn ? "in" : "out",
    date: Number.isNaN(createdDate.getTime()) ? "" : createdDate.toLocaleDateString(uiLocale(), { month: "short", day: "numeric", year: "numeric" }),
    category: TYPE_CATEGORY[txnType] ?? "payments",
    rawType: txnType,
    status: String(r.status ?? "pending"),
    reference,
    createdAtISO: createdAt,
  };
}

export function TransactionHistoryScreen({ onNavigate }: Props) {
  const { state } = useAppContext();
  const token = state.session.token;
  const [filter, setFilter] = useState<Filter>("all");
  const [search, setSearch] = useState("");
  const [txns, setTxns] = useState<TxnItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = async () => {
    if (!token) { setLoading(false); return; }
    setLoading(true);
    setError("");
    try {
      const { transactions } = await api.getTransactions(token);
      setTxns(transactions.map(mapTxn));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load transaction history.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void load(); }, [token]);

  const list = txns.filter((t) => {
    const matchFilter = filter === "all" || t.category === filter;
    const matchSearch = t.label.toLowerCase().includes(search.toLowerCase()) || t.reference.toLowerCase().includes(search.toLowerCase());
    return matchFilter && matchSearch;
  });

  const downloadStatement = () => {
    downloadTransactionStatement(txns.map((txn) => ({
      id: txn.id,
      type: txn.rawType,
      amount: txn.amount,
      status: txn.status,
      reference: txn.reference,
      createdAt: txn.createdAtISO,
    })));
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%", background: "#F9FAFB", paddingTop: 0 }}>
      <div style={{ background: "linear-gradient(135deg, #1768B5, #103B70)", padding: "16px 16px 14px" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 12 }}>
          <button type="button" aria-label={uiText("Back home")} onClick={() => onNavigate("home")} style={{ width: 36, height: 36, borderRadius: 10, background: "rgba(255,255,255,0.2)", border: "none", display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer" }}>
            <ArrowLeft size={18} color="white" />
          </button>
          <span style={{ fontSize: 17, fontWeight: 700, color: "white", flex: 1, minWidth: 0 }}><UiText text={"Transaction History"} /></span>
          <button onClick={downloadStatement} disabled={loading} aria-label={uiText("Download statement")} style={{ height: 36, padding: "0 10px", borderRadius: 10, background: "rgba(255,255,255,0.2)", border: "none", color: "white", display: "flex", gap: 6, alignItems: "center", fontSize: 11, fontWeight: 700, cursor: loading ? "default" : "pointer", opacity: loading ? 0.55 : 1 }}>
            <Download size={14} /><UiText text={" Statement "} /></button>
        </div>
        <div className="kuula-input-group kuula-input-group--dark" style={{ padding: "0 12px" }}>
          <Search size={14} color="currentColor" />
          <input aria-label={uiText("Search transactions...")} value={search} onChange={(e) => setSearch(e.target.value)} placeholder={uiText("Search transactions...")} style={{ background: "transparent", border: "none", outline: "none", fontSize: 13, flex: 1 }} />
        </div>
      </div>

      <div style={{padding:"10px 16px",background:"white"}}><ExportToolbar title="My transaction history" filename="kuula-my-transactions" columns={["Date","Type","Amount (UGX)","Status","Reference"]} rows={list.map(txn=>[txn.createdAtISO,txn.rawType,txn.amount,txn.status,txn.reference])} disabled={loading}/></div>
      <div style={{ display: "flex", gap: 8, padding: "10px 16px", background: "white", borderBottom: "1px solid #F3F4F6", overflowX: "auto", scrollbarWidth: "none" }}>
        {(["all", "loans", "payments"] as Filter[]).map((f) => (
          <button type="button" key={f} aria-pressed={filter === f} onClick={() => setFilter(f)} style={{ minHeight: 40, padding: "8px 16px", borderRadius: 20, border: "none", cursor: "pointer", fontSize: 12, fontWeight: 600, whiteSpace: "nowrap", background: filter === f ? "#1768B5" : "#F3F4F6", color: filter === f ? "white" : "#56616F", textTransform: "capitalize" }}><UiText text={f === "all" ? "All" : f === "loans" ? "Loans" : "Payments"} /></button>
        ))}
      </div>

      <div style={{ flex: 1, overflowY: "auto", padding: "12px 16px 90px", display: "flex", flexDirection: "column", gap: 10 }}>
        {error && <div role="alert" style={{ background: "#FFF1F1", color: "#9D3737", borderRadius: 12, padding: 12, fontSize: 12, display: "flex", justifyContent: "space-between", gap: 10 }}><span><UiText text={error} /></span><button onClick={() => void load()} style={{ border: 0, background: "transparent", color: "#9D3737", fontWeight: 700 }}><UiText text={"Retry"} /></button></div>}
        {loading && (
          <div style={{ textAlign: "center", padding: "40px 0", color: "#5B6B80" }}>
            <p style={{ fontSize: 14 }}><UiText text={"Loading transactions…"} /></p>
          </div>
        )}
        {!loading && list.map((t) => (
          <button key={t.id} onClick={() => { setSelectedTransaction({ id: t.id, type: t.rawType, amount: t.amount, status: t.status, reference: t.reference, createdAt: t.createdAtISO }); onNavigate("transaction-detail"); }} style={{ background: "white", borderRadius: 14, padding: "14px 16px", border: "1px solid #F3F4F6", boxShadow: "0 2px 4px rgba(0,0,0,0.04)", cursor: "pointer", textAlign: "left", display: "flex", alignItems: "center", gap: 12, width: "100%" }}>
            <div style={{ width: 40, height: 40, borderRadius: 12, background: t.type === "in" ? "#F0FDF4" : "#FEF2F2", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
              {t.type === "in" ? <ArrowDownLeft size={18} color="#178654" /> : <ArrowUpRight size={18} color="#B42318" />}
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <p style={{ fontSize: 13, fontWeight: 700, color: "#1F2937", margin: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}><UiText text={t.label} /></p>
              <p style={{ fontSize: 12, color: "#5B6B80", margin: "2px 0 0" }}><UiText text={t.sub ? `${t.sub} · ` : ""} />{t.date} · {t.status}</p>
            </div>
            <span style={{ fontSize: 14, fontWeight: 800, color: t.type === "in" ? "#178654" : "#B42318", flexShrink: 0 }}>
              <UiText text={t.type === "in" ? "+" : ""} />{ugx(Math.abs(t.amount))}
            </span>
          </button>
        ))}
        {!loading && !error && list.length === 0 && (
          <div style={{ textAlign: "center", padding: "40px 0", color: "#5B6B80" }}>
            <p style={{ fontSize: 16 }}><UiText text={txns.length ? "No matching transactions" : "No transactions yet"} /></p>
            <p style={{ fontSize: 13 }}><UiText text={txns.length ? "Try a different search or filter." : "Your settled and pending loan transactions will appear here."} /></p>
          </div>
        )}
      </div>

      <BottomNav active="wallet" onNavigate={onNavigate} />
    </div>
  );
}
