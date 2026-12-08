import { UiText } from "../../../i18n/ui-text";
import { ArrowLeft, CheckCircle } from "lucide-react";
import { useState, useRef } from "react";
import { useAppContext } from "../../context/AppContext";
import { api } from "../../api/client";
import { env } from "../../config/env";
import { getBusinessPhotos, getBusinessPhotoApplicationId, setBusinessPhotoApplicationId, clearBusinessPhotos, fileToDataUrl } from "../../lib/business-photos";
import { clearSavedLoanApplicationDraft, getSavedLoanApplicationDraft } from "../../lib/loan-application-autosave";
import { formatBusinessLoanPurposes } from "../../lib/business-loan-purpose";
import { getLoanDraft, setLoanDraft, setLastSubmittedApplicationId, type LoanDraft } from "../../lib/selection";
import { clearRememberedReferral, getRememberedReferral } from "../../lib/referral";

interface Props { onNavigate: (s: string) => void; }
function ugx(n: number) { return "UGX " + Math.round(n).toLocaleString("en-UG"); }
function submissionMessage(error: unknown, termDays: number): string {
  const message = error instanceof Error ? error.message : "";
  if (message.includes("repayment_not_affordable") || message.includes("requested_amount_above_limit")) {
    return termDays < 60
      ? "With the sales and expense figures entered, this amount needs a longer repayment term. Go back and select 60 or 90 days, then review and submit again."
      : "With the sales and expense figures entered, this amount is above the current affordability limit. Check that your monthly sales, expenses and existing debt are correct, or request a lower amount."
  }
  return message || "We could not confirm your application. Your case may already exist; check My Applications before retrying.";
}

export function LoanReviewScreen({ onNavigate }: Props) {
  const { state } = useAppContext();
  const token = state.session.token;
  const [draft] = useState<LoanDraft | null>(() => {
    const existingDraft = getLoanDraft();
    if (existingDraft) return existingDraft;
    const saved = state.user ? getSavedLoanApplicationDraft(state.user.id) : null;
    if (
      !saved?.businessDetails
      || saved.purposes?.length === 0
      || !saved?.employmentStatus
      || !saved.occupationOrBusiness.trim()
      || !saved.workDuration
      || !saved.incomeSource
      || saved.income <= 0
      || saved.expenses + saved.existingDebt >= saved.income
      || ((saved.purposes ?? [saved.purpose]).includes("Other") && !saved.otherPurpose.trim())
    ) return null;
    const restoredDraft: LoanDraft = {
      business: {
        ...saved.businessDetails,
        monthlySales: Math.round(saved.income),
        monthlyBusinessExpenses: Math.round(saved.expenses),
        monthlyExistingDebt: Math.round(saved.existingDebt),
      },
      amount: saved.amount,
      termDays: saved.termDays,
      purpose: formatBusinessLoanPurposes(saved.purposes ?? [saved.purpose], saved.otherPurpose),
      channel: saved.method,
      employmentStatus: saved.employmentStatus,
      occupationOrBusiness: saved.occupationOrBusiness,
      employerOrBusinessName: saved.employerOrBusinessName,
      workDuration: saved.workDuration,
      incomeSource: saved.incomeSource,
      repaymentSource: "",
      declaredMonthlyIncome: saved.income,
      declaredMonthlyExpenses: saved.expenses,
      existingDebtPayment: saved.existingDebt,
    };
    setLoanDraft(restoredDraft);
    return restoredDraft;
  });
  const [agreed, setAgreed] = useState(false);
  const [pendingApplicationId, setPendingApplicationId] = useState<string | null>(() => getBusinessPhotos().submittedApplicationId ?? getBusinessPhotoApplicationId(state.user?.id ?? ""));
  const [loading, setLoading] = useState(false);
  const submittingRef = useRef(false);
  const [submissionStage, setSubmissionStage] = useState<"idle" | "checking" | "creating" | "uploading" | "complete">("idle");
  const [error, setError] = useState("");

  if (!draft) {
    return <div style={{ height: "100%", display: "grid", placeItems: "center", background: "#F7FAF8", padding: 24 }}><div style={{ textAlign: "center", maxWidth: 340 }}><h2><UiText text={"Application details expired"} /></h2><p><UiText text={"Return to the credit form so Kuula can review the exact amount, term and affordability information you intend to submit."} /></p><button className="kuula-primary" onClick={() => onNavigate("loan-apply")}><UiText text={"Return to Application"} /></button></div></div>;
  }

  const submit = async () => {
    if (!agreed || submittingRef.current || !token || !state.user) return;
    submittingRef.current = true;
    setLoading(true);
    setError("");
    try {
      const { files, consent } = getBusinessPhotos();
      const hasPhotos = Object.values(files).some(file => Array.isArray(file) ? file.length > 0 : Boolean(file));
      if (hasPhotos && !consent) throw new Error("Photo consent is required for the photos you provided. Return to the application and confirm consent.");
      if (!env.USE_API) throw new Error("Submitting a business application requires a live Kuula server connection.");
      const { kyc } = await api.getKycStatus(token);
      if (kyc.loanEligible !== true) throw new Error("Your identity documents must be verified and approved before applying. Open Identity Verification to check their status.");
      setSubmissionStage("checking");
      let applicationId = pendingApplicationId ?? getBusinessPhotoApplicationId(state.user.id);
      if (!applicationId) {
        // If the first POST succeeded but the response was lost, a second
        // submission must not create another loan. Ask the user to resume
        // the existing case instead of guessing which case to attach to.
        const { applications } = await api.getApplications(token);
        const openCase = applications.find(application =>
          ["pending", "resubmitted", "offered", "approved", "disbursing", "active", "overdue"].includes(application.status));
        if (openCase) {
          throw new Error("Kuula already has an open loan application. Open My Applications to track it. Do not submit another request.");
        }
        setSubmissionStage("creating");
        // Partner attribution (e.g. a Tendlo referral) travels with the application only.
        const referralSource = getRememberedReferral();
        applicationId = (await api.submitApplication(token, referralSource ? { ...draft, referralSource } : draft)).application.id;
        clearRememberedReferral();
        setPendingApplicationId(applicationId);
        setBusinessPhotoApplicationId(applicationId, state.user.id);
      }
      setSubmissionStage("uploading");
      const photos: Record<string, string | string[]> = {};
      for (const [kind, file] of Object.entries(files)) {
        if (Array.isArray(file) && file.length) photos[kind] = await Promise.all(file.map(fileToDataUrl));
        else if (!Array.isArray(file) && file) photos[kind] = await fileToDataUrl(file);
      }
      if (Object.keys(photos).length) {
        // A prior timeout can mean that private evidence was stored despite
        // the client receiving no response. Query the server before retrying.
        const previous = await api.getBusinessPhotos(token, applicationId);
        const storedCounts = new Map<string, number>();
        for (const photo of previous.photos) storedCounts.set(photo.type, (storedCounts.get(photo.type) || 0) + 1);
        const requestedCounts = Object.entries(photos).map(([kind, values]) => [kind, Array.isArray(values) ? values.length : 1] as const);
        const alreadyUploaded = requestedCounts.every(([kind, count]) => (storedCounts.get(kind) || 0) >= count);
        if (!alreadyUploaded && previous.photos.length) throw new Error("Some business photos have already been received. Contact Kuula support so the case can be reconciled safely.");
        if (!alreadyUploaded) await api.uploadBusinessPhotos(token, applicationId, photos);
      }
      try {
        await api.deleteApplicationDraft(token);
      } catch (cleanupFailure) {
        console.error("The application was submitted, but its saved draft could not be cleared.", cleanupFailure);
        throw new Error("Your application was submitted, but Kuula could not clear the saved draft. Open My Applications to track it and do not submit again.");
      }
      setSubmissionStage("complete");
      setLastSubmittedApplicationId(applicationId);
      clearBusinessPhotos(state.user.id);
      clearSavedLoanApplicationDraft(state.user.id);
      setLoanDraft(null);
      onNavigate("loan-approval");
    } catch (e) {
      setError(submissionMessage(e, draft.termDays));
    } finally {
      submittingRef.current = false;
      setLoading(false);
      setSubmissionStage("idle");
    }
  };

  const Row = ({ label, value, bold }: { label: string; value: string; bold?: boolean }) => <div style={{ display: "flex", justifyContent: "space-between", gap: 12, padding: "10px 0", borderBottom: "1px solid #EEF2EF" }}><span style={{ fontSize: 13, color: "#68766F" }}><UiText text={label} /></span><span style={{ fontSize: 13, fontWeight: bold ? 800 : 600, color: bold ? "#0B5E3A" : "#1F2937", textAlign: "right" }}>{value}</span></div>;
  const canSubmit = Boolean(agreed && !loading && token && env.USE_API);

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%", background: "#F7FAF8", paddingTop: 0 }}>
      <div style={{ display: "flex", alignItems: "center", padding: "16px 16px 14px", background: "linear-gradient(135deg, #0B5E3A, #087148)" }}><button onClick={() => onNavigate("loan-apply")} style={{ width: 36, height: 36, borderRadius: 10, background: "rgba(255,255,255,0.2)", border: "none", display: "flex", alignItems: "center", justifyContent: "center" }}><ArrowLeft size={18} color="white" /></button><div style={{ marginLeft: 12 }}><span style={{ fontSize: 17, fontWeight: 700, color: "white", display: "block" }}><UiText text={"Review Application"} /></span><span style={{ fontSize: 11, color: "rgba(255,255,255,0.75)" }}><UiText text={"Confirm the exact information sent for underwriting"} /></span></div></div>

      <div style={{ flex: 1, overflowY: "auto", padding: "20px 16px 140px", display: "flex", flexDirection: "column", gap: 16 }}>
        <div style={{ background: "#EDF8F2", borderRadius: 16, padding: 16, border: "1px solid #B7DEC9" }}><p style={{ fontSize: 12, color: "#425149", fontWeight: 600, margin: "0 0 4px" }}><UiText text={"REQUESTED AMOUNT"} /></p><p style={{ fontSize: 34, fontWeight: 900, color: "#0B5E3A", margin: 0 }}>{ugx(draft.amount)}</p><p style={{ fontSize: 12, color: "#68766F", margin: "4px 0 0" }}>{draft.termDays}<UiText text={"-day term · "} /><UiText text={draft.purpose} /> · {draft.channel}</p></div>

        <div style={{ background: "white", borderRadius: 16, padding: 16 }}>
          <p style={{ fontSize: 14, fontWeight: 800, color: "#1F2937", margin: "0 0 4px" }}><UiText text={"Business information"} /></p>
          <Row label="Status" value={draft.employmentStatus} />
          <Row label="Occupation / business" value={draft.occupationOrBusiness} />
          <Row label="Employer / business name" value={draft.employerOrBusinessName || "Not provided"} />
          <Row label="Time in current work" value={draft.workDuration} />
          <Row label="Primary income source" value={draft.incomeSource} />
          <Row label="Sector" value={draft.business.sector} />
          <Row label="Registration status" value={draft.business.tradingAs} />
          <Row label="Registration number" value={draft.business.registrationNumber || "Not registered"} />
          <Row label="District and location" value={draft.business.district + " · " + draft.business.physicalAddress} />
          {draft.business.latitude != null && draft.business.longitude != null && <Row label="Pinned GPS location" value={`${draft.business.latitude.toFixed(6)}, ${draft.business.longitude.toFixed(6)}`} />}
          <Row label="Months trading" value={String(draft.business.tradingMonths)} />
          <Row label="Typical monthly business sales" value={ugx(draft.business.monthlySales)} />
          <Row label="Monthly operating expenses" value={ugx(draft.business.monthlyBusinessExpenses)} />
          <Row label="Existing debt repayments" value={ugx(draft.business.monthlyExistingDebt)} />
          <Row label="Guarantor contacts" value={draft.business.guarantors?.map(item => item.name).join(" · ") || "Not provided"} />

        </div>

        <div style={{ background: "white", borderRadius: 16, padding: 16 }}>
          <p style={{ fontSize: 14, fontWeight: 800, color: "#1F2937" }}><UiText text={"Requested loan details"} /></p>
          <Row label="Requested principal" value={ugx(draft.amount)} />
          <p style={{ fontSize: 12, color: "#68766F" }}><UiText text={"This is an application, not a priced offer. The authorized credit team will determine interest and additional charges. You will review the complete final loan offer and repayment schedule before accepting any contract."} /></p>
        </div>

        <div style={{ background: "white", borderRadius: 16, padding: 16 }}><p style={{ fontSize: 14, fontWeight: 800, color: "#1F2937", margin: "0 0 4px" }}><UiText text={"Affordability Declaration"} /></p><Row label="Monthly business sales" value={ugx(draft.declaredMonthlyIncome)} /><Row label="Monthly business expenses" value={ugx(draft.declaredMonthlyExpenses)} /><Row label="Existing monthly debt" value={ugx(draft.existingDebtPayment)} /><p style={{ fontSize: 11, color: "#68766F", lineHeight: 1.55, margin: "12px 0 0" }}><UiText text={"These are declarations, not automatic approval. Kuula’s server also requires current KYC, credit evidence and affordability checks, and rechecks eligibility before approval and disbursement."} /></p></div>

        <div style={{ background: "#EFF6F1", padding: 14, borderRadius: 12, fontSize: 12, color: "#225036" }}>
          <strong><UiText text={"Before submitting"} /></strong>
          <p style={{ margin: "6px 0 0" }}><UiText text={"Your business details, location, affordability declaration, guarantor contacts and photo evidence will be reviewed. Submitting does not approve or disburse a loan."} /></p>
          <p style={{ margin: "6px 0 0" }}><UiText text={"Photos: "} /><UiText text={getBusinessPhotos().files.exterior ? "Exterior ready" : "Exterior missing"} /> · <UiText text={getBusinessPhotos().files.interior ? "Interior ready" : "Interior missing"} /> · <UiText text={getBusinessPhotos().files.applicant_at_business ? "Applicant at business ready" : "Applicant photo missing"} /></p>
        </div>
        <button disabled={loading} onClick={() => setAgreed(!agreed)} style={{ display: "flex", alignItems: "flex-start", gap: 12, background: agreed ? "#F0FDF4" : "#FFF", border: `1.5px solid ${agreed ? "#0B5E3A" : "#DDE5E0"}`, borderRadius: 12, padding: "12px 14px", textAlign: "left", opacity: loading ? .55 : 1 }}><div style={{ width: 22, height: 22, borderRadius: 6, border: `2px solid ${agreed ? "#0B5E3A" : "#D1D5DB"}`, background: agreed ? "#0B5E3A" : "transparent", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>{agreed && <CheckCircle size={14} color="white" />}</div><p style={{ fontSize: 12, color: "#374151", margin: 0, lineHeight: 1.6 }}><UiText text={"I confirm the application, livelihood and affordability information above is accurate to the best of my knowledge. I understand this is a credit application, not a loan agreement or guarantee of approval."} /></p></button>
      </div>

      <div style={{ position: "absolute", bottom: 0, left: 0, right: 0, padding: "10px 16px 36px", background: "white", borderTop: "1px solid #E8EEEA" }}>{error && <p role="alert" style={{ fontSize: 12, color: "#B91C1C", textAlign: "center", marginBottom: 8 }}><UiText text={error} /> <button type="button" onClick={() => onNavigate("loan-history")} style={{ textDecoration: "underline", color: "#0B5E3A", border: 0, background: "none" }}><UiText text={"My Applications"} /></button></p>}
        {loading && <p role="status" aria-live="polite" style={{ fontSize: 12, color: "#0B5E3A", textAlign: "center" }}><UiText text={submissionStage === "checking" ? "Checking existing applications..." : submissionStage === "creating" ? "Submitting the loan application..." : submissionStage === "uploading" ? "Securely uploading business photographs..." : "Finishing submission..."} /></p>}<p style={{ fontSize: 10.5, color: "#89948E", textAlign: "center", marginBottom: 10 }}><UiText text={"Any credit is subject to eligibility, applicable disclosures, customer acceptance and provider-confirmed settlement."} /></p><button onClick={submit} disabled={!canSubmit} className="kuula-primary" style={{ width: "100%", height: 52, opacity: canSubmit ? 1 : .55 }}><UiText text={loading ? "Processing securely..." : "Submit application for review"} /></button></div>
    </div>
  );
}
