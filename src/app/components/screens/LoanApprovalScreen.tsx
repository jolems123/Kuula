import { UiText, uiText } from "../../../i18n/ui-text";
import { Clock, CheckCircle, XCircle, Home, FileText, Send } from "lucide-react";
import { useState, useEffect, useCallback } from "react";
import { useAppContext } from "../../context/AppContext";
import { api, type LoanApplication } from "../../api/client";
import { env } from "../../config/env";
import { getLastSubmittedApplicationId, getSelectedLoanApplicationId, setSelectedLoanApplicationId } from "../../lib/selection";
import { getDisbursementStatus, type DisbursementBatchStatus } from "../../api/disbursement";

interface Props { onNavigate: (s: string) => void; }

type Status = "pending" | "offered" | "disbursing" | "approved" | "rejected";

function ugx(n: number) { return "UGX " + n.toLocaleString("en-UG"); }
function fmtDateTime(iso: string | null) {
  if (!iso) return "—";
  return new Date(iso).toLocaleString([], {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function LoanApprovalScreen({ onNavigate }: Props) {
  const { state } = useAppContext();
  const token = state.session.token;
  const useServer = env.USE_API && !!token;
  const [app, setApp] = useState<LoanApplication | null>(null);
  const [fetchError, setFetchError] = useState(false);
  const [payout, setPayout] = useState<DisbursementBatchStatus | null>(null);
  const [submittedId] = useState(getLastSubmittedApplicationId);

  const refresh = useCallback(async () => {
    if (!useServer || !token) return;
    try {
      const { applications } = await api.getApplications(token);
      const selectedId = getSelectedLoanApplicationId() || submittedId;
      const chosen = (selectedId ? applications.find(application => application.id === selectedId) : null)
        ?? applications.find(application => application.status === "offered")
        ?? applications[0];
      if (chosen) setApp(chosen);
      setFetchError(false);
    } catch {
      // Do not invent a loan decision when the server cannot be reached.
      setFetchError(true);
    }
  }, [useServer, token, submittedId]);

  useEffect(() => {
    if (!useServer) return;
    void refresh();
    const timer = setInterval(() => { void refresh(); }, 4000);
    return () => clearInterval(timer);
  }, [useServer, refresh]);

  useEffect(() => {
    if (!token || !app || app.status !== "disbursing") { setPayout(null); return; }
    let active = true;
    const fetchPayout = async () => {
      try {
        const response = await getDisbursementStatus(token, app.id);
        if (active) setPayout(response.disbursement);
      } catch { if (active) setPayout(null); }
    };
    void fetchPayout();
    const timer = window.setInterval(() => { void fetchPayout(); }, 12000);
    return () => { active = false; window.clearInterval(timer); };
  }, [token, app?.id, app?.status]);

  const toDisplayStatus = (status: LoanApplication["status"] | undefined): Status => {
    if (status === "active" || status === "paid" || status === "overdue") return "approved";
    if (status === "disbursing") return "disbursing";
    if (status === "offered") return "offered";
    if (status === "rejected" || status === "failed" || status === "expired" || status === "cancelled") return "rejected";
    return "pending";
  };

  const status: Status = useServer ? toDisplayStatus(app?.status) : "pending";
  const phone = state.user?.phone ?? "";
  const isDirectPayee = Boolean(app?.partnerFinancingRequestId || app?.payeeName || app?.partnerName);
  const settlementTarget = app?.payeeName || app?.partnerName || "the verified partner";
  const paymentNetwork = payout?.network === "airtel" || /airtel/i.test(app?.channel || "") ? "Airtel Money" :
    payout?.network === "mtn" || /mtn/i.test(app?.channel || "") ? "MTN Mobile Money" : "Mobile Money";
  const awaitingFinance = payout?.status === "awaiting_release";
  const settlementNeedsReview = ["failed", "attention_required", "cancelled"].includes(payout?.status || "");

  const config = {
    pending: {
      Icon: Clock,
      color: "#B7791F",
      bg: "#FFF9E8",
      border: "#F6E4A5",
      title: "Application Under Review",
      sub: "Kuula is reviewing your identity, affordability and supporting information. We will update you here when the review changes.",
      badge: { text: "Pending Review", color: "#7C5B14", bg: "#FFF1B8" },
    },
    offered: {
      Icon: FileText,
      color: "#1768B5",
      bg: "#EDF5FC",
      border: "#C9DDF1",
      title: "Credit Approved — Action Required",
      sub: "Review and accept your credit agreement. The agreement shows the approved amount, repayment terms and settlement destination.",
      badge: { text: "Awaiting Your Acceptance", color: "#103B70", bg: "#E2EFFB" },
    },
    disbursing: {
      Icon: Send,
      color: "#2563EB",
      bg: "#EFF6FF",
      border: "#BFDBFE",
      title: awaitingFinance ? "Awaiting Kuula Payment Authorization" :
        settlementNeedsReview ? "Payment Requires Kuula Review" :
        isDirectPayee ? "Partner Payment Pending" : "Mobile Money Payment Pending",
      sub: isDirectPayee
        ? uiText("Kuula is processing payment to {{payee}}. We will confirm here only after the payment provider settles it.", { payee: settlementTarget })
        : awaitingFinance ? `Your signed loan is awaiting independent Kuula Finance release to ${paymentNetwork}. No funds have been sent yet.` :
          settlementNeedsReview ? `Your ${paymentNetwork} payment requires Kuula review. Funds are not confirmed as received.` :
          `Your ${paymentNetwork} payment is being processed or its status is being verified. Funds are confirmed only after provider settlement.`,
      badge: { text: awaitingFinance ? "Awaiting Finance" : settlementNeedsReview ? "Review required" : "Settlement pending", color: "#1E40AF", bg: "#DBEAFE" },
    },
    approved: {
      Icon: CheckCircle,
      color: "#14734C",
      bg: "#F0FDF4",
      border: "#BFE1CD",
      title: isDirectPayee ? "Partner Payment Confirmed" : "Disbursement Confirmed",
      sub: isDirectPayee
        ? uiText("The payment provider has confirmed settlement to {{payee}}.", { payee: settlementTarget })
        : "The payment provider has confirmed that your Mobile Money disbursement settled successfully.",
      badge: { text: "Settled", color: "#166534", bg: "#DCFCE7" },
    },
    rejected: {
      Icon: XCircle,
      color: "#B42318",
      bg: "#FEF3F2",
      border: "#FECACA",
      title: "Application Not Approved",
      sub: "Kuula cannot approve this application at this time. You can review your application status or contact support before applying again.",
      badge: { text: "Not Approved", color: "#991B1B", bg: "#FEE2E2" },
    },
  }[status];

  const { Icon } = config;

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%", background: "#F8FAFC", paddingTop: 0, alignItems: "center" }}>
      <div style={{ width: "100%", background: config.bg, padding: "32px 24px", display: "flex", flexDirection: "column", alignItems: "center", gap: 16, borderBottom: `1px solid ${config.border}` }}>
        <div style={{ width: 88, height: 88, borderRadius: 44, background: "white", boxShadow: `0 8px 24px ${config.color}24`, display: "flex", alignItems: "center", justifyContent: "center" }}>
          <Icon size={52} color={config.color} strokeWidth={1.5} />
        </div>
        <div style={{ textAlign: "center" }}>
          <h1 style={{ fontSize: 22, fontWeight: 800, color: "#1F2937", margin: 0 }}><UiText text={config.title} /></h1>
          <p style={{ fontSize: 13, color: "#475569", marginTop: 8, lineHeight: 1.6 }}><UiText text={config.sub} /></p>
        </div>
        <span style={{ fontSize: 12, fontWeight: 700, color: config.badge.color, background: config.badge.bg, padding: "4px 16px", borderRadius: 20 }}>
          ● <UiText text={config.badge.text} />
        </span>
      </div>

      {fetchError && <p role="alert" style={{ margin: 12, padding: 12, background: "#FFF3D8", borderRadius: 12, color: "#705510", fontSize: 12 }}><UiText text={"Unable to refresh application status. The last confirmed information is shown; please retry once connected."} /></p>}
      <div tabIndex={0} style={{ width: "100%", flex: 1, overflowY: "auto", padding: "20px 16px 120px", display: "flex", flexDirection: "column", gap: 14 }}>
        {status === "approved" && (
          <div style={{ background: "#EDF5FC", borderRadius: 16, padding: "16px", border: "1px solid #C9DDF1" }}>
            <p style={{ fontSize: 12, color: "#374151", fontWeight: 600, margin: "0 0 4px" }}><UiText text={"Amount Settled"} /></p>
            <p style={{ fontSize: 32, fontWeight: 900, color: "#1768B5", margin: 0 }}><UiText text={app ? ugx(app.amount) : "—"} /></p>
            <p style={{ fontSize: 12, color: "#475569", margin: "4px 0 0" }}>
              {isDirectPayee ? `Provider-confirmed payment to ${settlementTarget}` : phone ? `Provider-confirmed payment to ${phone}` : "Provider-confirmed Mobile Money payment"}
            </p>
          </div>
        )}

        {status === "offered" && (
          <div style={{ background: "#EDF5FC", borderRadius: 16, padding: "16px", border: "1px solid #C9DDF1" }}>
            <p style={{ fontSize: 12, color: "#103B70", fontWeight: 600, margin: "0 0 4px" }}><UiText text={"Approved Amount"} /></p>
            <p style={{ fontSize: 32, fontWeight: 900, color: "#1768B5", margin: 0 }}><UiText text={app ? ugx(app.amount) : "—"} /></p>
            <p style={{ fontSize: 12, color: "#345E84", margin: "4px 0 0" }}>
              {isDirectPayee
                ? `Accept the agreement to request settlement to ${settlementTarget}.`
                : `Accept the agreement to request ${paymentNetwork} disbursement${phone ? ` to ${phone}` : ""}.`}
            </p>
          </div>
        )}

        {status === "disbursing" && (
          <div style={{ background: "#EFF6FF", borderRadius: 16, padding: "16px", border: "1px solid #BFDBFE" }}>
            <p style={{ fontSize: 12, color: "#1E40AF", fontWeight: 700, margin: "0 0 4px" }}><UiText text={"Processing Amount"} /></p>
            <p style={{ fontSize: 32, fontWeight: 900, color: "#1D4ED8", margin: 0 }}><UiText text={app ? ugx(app.amount) : "—"} /></p>
            <p style={{ fontSize: 12, color: "#1E3A8A", margin: "4px 0 0" }}><UiText text={awaitingFinance ? "Independent Kuula Finance authorization is still required. No payout has been sent." : settlementNeedsReview ? "Kuula is reviewing this payment. Do not initiate another request." : `Do not submit the offer again. ${paymentNetwork} payment confirmation is pending.`} /></p>
          </div>
        )}

        <div style={{ background: "white", borderRadius: 16, padding: "16px", boxShadow: "0 2px 8px rgba(0,0,0,0.05)" }}>
          {[
            { label: "Agreement reference", value: app?.agreementNumber ?? "—" },
            { label: "Requested principal", value: app ? ugx(app.amount) : "—" },
            { label: "Term", value: app ? uiText("{{count}} days", { count: app.termDays }) : "—" },
            { label: "Payment network", value: isDirectPayee ? "Verified partner destination" : paymentNetwork },
            { label: "Applied On", value: app ? fmtDateTime(app.createdAt) : "—" },
            { label: "Decision Time", value: status === "pending" ? "In progress..." : (app ? fmtDateTime(app.decidedAt) : "—") },
            { label: "Total Repayment", value: app?.total ? ugx(app.total) : "—" },
          ].map((row, index, rows) => (
            <div key={row.label} style={{ display: "flex", justifyContent: "space-between", padding: "9px 0", borderBottom: index < rows.length - 1 ? "1px solid #F3F4F6" : "none" }}>
              <span style={{ fontSize: 13, color: "#56616F" }}><UiText text={row.label} /></span>
              <span style={{ fontSize: 13, fontWeight: 600, color: "#1F2937" }}>{row.value}</span>
            </div>
          ))}
        </div>

        {status === "rejected" && (
          <div style={{ background: "#FEF2F2", borderRadius: 12, padding: "14px", border: "1px solid #FECACA" }}>
            <p style={{ fontSize: 13, fontWeight: 700, color: "#991B1B", margin: "0 0 6px" }}><UiText text={"What can I do next?"} /></p>
            <p style={{ fontSize: 12, color: "#B91C1C", margin: 0, lineHeight: 1.6 }}><UiText text={" For questions about a rejected application, contact Kuula support. Any future application will be reviewed by a loan officer. "} /></p>
          </div>
        )}
      </div>

      <div style={{ position: "absolute", bottom: 0, left: 0, right: 0, padding: "12px 16px 36px", background: "white", borderTop: "1px solid #E2E8F0", display: "flex", gap: 10 }}>
        <button onClick={() => onNavigate("home")} style={{ flex: 1, height: 50, borderRadius: 14, background: "#F4F7FA", color: "#374151", fontSize: 14, fontWeight: 700, border: "none", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", gap: 6 }}>
          <Home size={16} /><UiText text={" Home "} /></button>
        {status === "offered" && (
          <button onClick={() => { if (app) setSelectedLoanApplicationId(app.id); onNavigate("loan-agreement"); }} style={{ flex: 1, height: 50, borderRadius: 14, background: "#1768B5", color: "white", fontSize: 14, fontWeight: 700, border: "none", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", gap: 6 }}>
            <FileText size={16} /><UiText text={" Review & Accept Terms "} /></button>
        )}
        {status === "disbursing" && (
          <button onClick={() => { if (app) setSelectedLoanApplicationId(app.id); onNavigate("loan-agreement"); }} style={{ flex: 1, height: 50, borderRadius: 14, background: "#1768B5", color: "white", fontSize: 14, fontWeight: 700, border: "none", cursor: "pointer" }}>
            <UiText text={"View Payment Status"} />
          </button>
        )}
        {status === "approved" && (
          <button onClick={() => onNavigate("loan-detail")} style={{ flex: 1, height: 50, borderRadius: 14, background: "#1768B5", color: "white", fontSize: 14, fontWeight: 700, border: "none", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", gap: 6 }}>
            <FileText size={16} /><UiText text={" View Credit "} /></button>
        )}
        {status === "rejected" && (
          <button onClick={() => onNavigate("loan-history")} style={{ flex: 1, height: 50, borderRadius: 14, background: "#1768B5", color: "white", fontSize: 14, fontWeight: 700, border: "none", cursor: "pointer" }}><UiText text={" View Applications "} /></button>
        )}
      </div>
    </div>
  );
}
