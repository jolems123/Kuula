import { useState } from "react";
import { ExpenditureSummary } from "../ExpenditureDetails";
import { AlertTriangle, CheckCircle2, FileCheck2, ShieldCheck } from "lucide-react";
import { AdminCard } from "../AdminLayout";
import { api } from "../../api/client";
import { useAppContext } from "../../context/AppContext";

const BORDER = "#E2E8F0";
const GREEN = "#1768B5";
const ugx = (value: unknown) => value == null ? "—" : `UGX ${Math.round(Number(value)).toLocaleString("en-UG")}`;

function statusLabel(value: string) {
  if (value === "verified") return "Verified";
  if (value === "received") return "Received";
  if (value === "not_provided") return "Not provided";
  return "Missing";
}

function ProposedTerms({ detail }: { detail: Record<string, any> }) {
  const proposal = (detail.pricingProposals || []).find((item: Record<string, any>) => item.status === "proposed" || item.status === "approved");
  const charges = (Array.isArray(proposal?.fee_breakdown) ? proposal.fee_breakdown : []) as Array<{ label: string; amount: number }>;
  const rows: Array<[string, string]> = proposal ? [
    ["Principal", ugx(proposal.principal)],
    ["Term", `${proposal.term_days} days`],
    ["Annual interest rate", `${Number((Number(proposal.apr) * 100).toFixed(2))}%`],
    ["Interest", ugx(proposal.interest)],
    ...(charges.length ? charges.map((item): [string, string] => [item.label, ugx(item.amount)]) : [["Additional charges", "None"] as [string, string]]),
    ["Customer repays", ugx(proposal.total)],
  ] : [];
  return <AdminCard>
    <h3 style={{ marginTop: 0 }}>Proposed terms{proposal?.status === "approved" ? " · approved" : ""}</h3>
    {!proposal && <p style={{ fontSize: 13, color: "#56657A", margin: 0 }}>The loan officer has not priced this case yet. It cannot move forward without a pricing proposal.</p>}
    {rows.map(([label, value]) => <div key={label} style={{ display: "flex", justifyContent: "space-between", gap: 12, padding: "8px 0", borderBottom: `1px solid ${BORDER}`, fontSize: 13 }}><span style={{ color: "#56657A" }}>{label}</span><strong>{value}</strong></div>)}
  </AdminCard>;
}

export function CreditCaseSummaryPanel({ detail }: { detail: Record<string, any> }) {
  const { state } = useAppContext();
  const [businessReviewNotes, setBusinessReviewNotes] = useState("");
  const [businessReviewError, setBusinessReviewError] = useState<string | null>(null);
  const [businessReviewBusy, setBusinessReviewBusy] = useState(false);
  const [savedBusinessReview, setSavedBusinessReview] = useState<{ applicationId: string; notes: string } | null>(null);
  const application = detail.application || {};
  const livelihood = application.livelihood || {};
  const affordability = application.affordability || {};
  const risk = detail.riskSummary || {};
  const checklist = (detail.documentChecklist || []) as Array<Record<string, any>>;
  const evaluation = detail.evaluations?.[0] || {};
  const requested = Number(application.amount || 0);
  const underwritten = affordability.approvedLimit == null ? application.underwriting?.approvedLimit : affordability.approvedLimit;
  const officerRecommended = evaluation.recommended_amount == null ? null : Number(evaluation.recommended_amount);
  const missing = (risk.missingRequiredEvidence || []) as string[];
  const isLevelTwo = Number(detail.case?.current_level) === 2;
  const businessReviewVerified = application.businessReviewStatus === "verified"
    || savedBusinessReview?.applicationId === application.id;
  const verifyBusiness = async () => {
    const notes = businessReviewNotes.trim();
    if (!state.session.token || !application.id) return;
    if (notes.length < 15) {
      setBusinessReviewError("Enter at least 15 characters describing the business verification findings.");
      return;
    }
    setBusinessReviewBusy(true);
    setBusinessReviewError(null);
    try {
      await api.reviewBusiness(state.session.token, application.id, "verified", notes);
      setSavedBusinessReview({ applicationId: application.id, notes });
      setBusinessReviewNotes("");
    } catch (error) {
      setBusinessReviewError(error instanceof Error ? error.message : "Could not record the business verification.");
    } finally {
      setBusinessReviewBusy(false);
    }
  };

  return <div style={{ display: "grid", gap: 14, marginBottom: 14 }}>
    <ExpenditureSummary business={application.businessProfile} requestedAmount={requested} />
    <ProposedTerms detail={detail} />
    {isLevelTwo && application.businessProfile && <AdminCard>
      <h3 style={{ marginTop: 0 }}>Business assessment · required before final approval</h3>
      {businessReviewVerified
        ? <p role="status" style={{ color: GREEN, marginBottom: 0 }}>Business assessment verified. Level 3 must make the final decision independently.</p>
        : <>
          <p style={{ fontSize: 12, color: "#56657A" }}>Record your findings from the business review. Photos are optional; documented findings are required for Level 3 approval.</p>
          <textarea
            aria-label="Business verification findings"
            value={businessReviewNotes}
            onChange={event => setBusinessReviewNotes(event.target.value)}
            maxLength={2000}
            rows={4}
            style={{ width: "100%", boxSizing: "border-box", padding: 11, border: `1px solid ${BORDER}`, borderRadius: 9 }}
            placeholder="Describe the business and the checks you completed (at least 15 characters)."
          />
          {businessReviewError && <p role="alert" style={{ color: "#B91C1C", fontSize: 12 }}>{businessReviewError}</p>}
          <button type="button" disabled={businessReviewBusy || businessReviewNotes.trim().length < 15} onClick={() => void verifyBusiness()} style={{ border: 0, borderRadius: 9, padding: "10px 14px", marginTop: 9, background: GREEN, color: "white", fontWeight: 700, opacity: businessReviewBusy || businessReviewNotes.trim().length < 15 ? 0.6 : 1 }}>
            {businessReviewBusy ? "Saving verification…" : "Mark business verified"}
          </button>
        </>}
    </AdminCard>}
    <AdminCard>
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 10 }}>
        {risk.status === "clear" ? <ShieldCheck size={18} color={GREEN}/> : <AlertTriangle size={18} color="#B45309"/>}
        <h3 style={{ margin: 0 }}>Credit risk summary</h3>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(4,minmax(0,1fr))", gap: 9 }}>
        {[
          ["Requested", ugx(requested)],
          ["System approved limit", ugx(underwritten)],
          ["Max affordable repayment", ugx(affordability.maxAffordablePayment ?? application.underwriting?.maxAffordablePayment)],
          ["Officer recommendation", ugx(officerRecommended)],
        ].map(([label,value]) => <div key={label} style={{ padding: 10, border: `1px solid ${BORDER}`, borderRadius: 10 }}><div style={{ fontSize: 10, color: "#56657A", fontWeight: 800, textTransform: "uppercase" }}>{label}</div><div style={{ fontSize: 13, fontWeight: 800, marginTop: 4 }}>{value}</div></div>)}
      </div>
      {(risk.underwritingMissing || risk.approvedLimitMissing || risk.affordabilityMissing || risk.affordabilityNonPositive) && <div style={{ marginTop: 10, padding: 9, borderRadius: 9, background: "#FEF2F2", color: "#991B1B", fontSize: 12 }}>Credit clearance unavailable: {risk.underwritingMissing ? "underwriting assessment missing; " : ""}{risk.approvedLimitMissing ? "approved limit not established; " : ""}{risk.affordabilityMissing ? "affordability not assessed; " : ""}{risk.affordabilityNonPositive ? "affordable repayment is non-positive; " : ""}refer for review before advancing.</div>}
      {risk.requestedAboveLimit && <div style={{ marginTop: 10, padding: 9, borderRadius: 9, background: "#FFF7ED", color: "#9A3412", fontSize: 12 }}>Requested amount exceeds the current system-approved limit.</div>}
      {missing.length > 0 && <div style={{ marginTop: 8, padding: 9, borderRadius: 9, background: "#FEF2F2", color: "#991B1B", fontSize: 12 }}>Missing required evidence: {missing.join(", ")}.</div>}
      {(risk.flags || []).length > 0 && <div style={{ marginTop: 8, fontSize: 11, color: "#56657A" }}>Underwriting flags: {(risk.flags as string[]).join(", ")}</div>}
    </AdminCard>

    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14 }}>
      <AdminCard>
        <h3 style={{ marginTop: 0 }}>Borrower declarations</h3>
        {[
          ["Employment / livelihood", livelihood.employmentStatus],
          ["Occupation / activity", livelihood.occupationOrBusiness],
          ["Employer / business", livelihood.employerOrBusinessName],
          ["Time in work / business", livelihood.workDuration],
          ["Primary income source", livelihood.incomeSource],
          ["Primary repayment source", livelihood.repaymentSource],
        ].map(([label,value]) => <div key={label} style={{ display: "flex", justifyContent: "space-between", gap: 12, padding: "7px 0", borderBottom: `1px solid ${BORDER}`, fontSize: 12 }}><span style={{ color: "#56657A" }}>{label}</span><strong style={{ textAlign: "right" }}>{value || "—"}</strong></div>)}
      </AdminCard>
      <AdminCard>
        <h3 style={{ marginTop: 0 }}>Affordability evidence</h3>
        {[
          ["Declared monthly income", ugx(affordability.declaredMonthlyIncome)],
          ["Verified monthly income", affordability.verifiedMonthlyIncome == null ? "Not independently verified" : ugx(affordability.verifiedMonthlyIncome)],
          ["Declared monthly expenses", ugx(affordability.declaredMonthlyExpenses)],
          ["Existing monthly debt", ugx(affordability.existingDebtPayment)],
          ["Disposable income", ugx(affordability.disposableIncome)],
        ].map(([label,value]) => <div key={label} style={{ display: "flex", justifyContent: "space-between", gap: 12, padding: "7px 0", borderBottom: `1px solid ${BORDER}`, fontSize: 12 }}><span style={{ color: "#56657A" }}>{label}</span><strong style={{ textAlign: "right" }}>{value}</strong></div>)}
        <p style={{ fontSize: 10.5, color: "#56657A", lineHeight: 1.5, marginBottom: 0 }}>Declared income is shown separately from independently verified income and must not be treated as verified evidence. Until income is verified, disposable income and affordability count only 60% of declared sales.</p>
      </AdminCard>
    </div>

    <AdminCard>
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 9 }}><FileCheck2 size={18} color={GREEN}/><h3 style={{ margin: 0 }}>Document & evidence checklist</h3></div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(2,minmax(0,1fr))", gap: 8 }}>
        {checklist.map((item) => {
          const ok = item.status === "verified" || item.status === "received";
          return <div key={item.key} style={{ border: `1px solid ${ok ? "#BBF7D0" : item.required ? "#FECACA" : BORDER}`, background: ok ? "#F0FDF4" : item.required ? "#FEF2F2" : "#F8FAFC", padding: 10, borderRadius: 10 }}>
            <div style={{ display: "flex", gap: 7, alignItems: "center" }}>{ok ? <CheckCircle2 size={15} color={GREEN}/> : <AlertTriangle size={15} color={item.required ? "#B91C1C" : "#64748B"}/>}<strong style={{ fontSize: 12 }}>{item.label}</strong><span style={{ marginLeft: "auto", fontSize: 10, color: "#56657A" }}>{item.required ? "Required" : "Optional"}</span></div>
            <div style={{ marginTop: 4, fontSize: 11, color: "#475569" }}>{statusLabel(String(item.status))} · {item.detail}</div>
          </div>;
        })}
      </div>
    </AdminCard>
  </div>;
}
