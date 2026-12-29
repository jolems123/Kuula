import { useEffect, useState } from "react";
import { Camera, RefreshCw, Send, Upload } from "lucide-react";
import { AdminLayout, AdminCard, AdminPageHeader } from "../AdminLayout";
import { ErrorBox } from "../StaffErrorBox";
import { PRICING } from "../../lib/pricing";
import { creditOperationsApi, type OperationsStaff } from "../../api/credit-operations";
import { useAppContext } from "../../context/AppContext";
import { getCreditOperationsSelection, setCustomer360Id } from "../../lib/selection";
import { CreditCaseSummaryPanel } from "./CreditCaseSummaryPanel";
import { captureLocation } from "../../lib/location";

interface Props { onNavigate: (screen: string) => void; }
const GREEN = "#1768B5";
const BORDER = "#E2E8F0";
const button = { border: `1px solid ${BORDER}`, background: "white", borderRadius: 9, padding: "9px 12px", fontWeight: 700, cursor: "pointer" } as const;
const primary = { ...button, border: "none", background: GREEN, color: "white" } as const;
const input = { width: "100%", height: 42, border: `1px solid ${BORDER}`, borderRadius: 9, padding: "0 11px", boxSizing: "border-box" as const, outline: "none", fontSize: 13, background: "white" };
const textarea = { width: "100%", minHeight: 92, border: `1px solid ${BORDER}`, borderRadius: 9, padding: 11, boxSizing: "border-box" as const, outline: "none", fontSize: 13, resize: "vertical" as const, background: "white" };
const fmt = (value: unknown) => value ? new Date(String(value)).toLocaleString("en-UG", { dateStyle: "medium", timeStyle: "short" }) : "—";
const ugx = (value: unknown) => `UGX ${Math.round(Number(value || 0)).toLocaleString("en-UG")}`;

export function OfficerPricingForm({token,applicationId,saved,onSaved}:{token:string|null;applicationId:string;saved?:Record<string,any>;onSaved:()=>Promise<void>}) {
  const [rate,setRate]=useState(saved ? String(Number((Number(saved.apr) * 100).toFixed(2))) : "");
  const [charges,setCharges]=useState<Array<{label:string;amount:string}>>(() => (Array.isArray(saved?.fee_breakdown) ? saved.fee_breakdown : []).map((item: { label: string; amount: number }) => ({ label: item.label, amount: String(item.amount) })));
  const [saving,setSaving]=useState(false);
  const [message,setMessage]=useState("");
  const propose=async()=>{
    if(!token)return;
    setSaving(true);setMessage("");
    try {
      const parsed=charges.map(c=>({label:c.label.trim(),amount:Number(c.amount)}));
      if(rate.trim()==="" || parsed.some(c=>!c.label||!Number.isSafeInteger(c.amount)||c.amount<0))throw new Error("Enter a valid interest rate and describe each additional charge.");
      if(Number(rate)<0||Number(rate)>PRICING.MAX_APR*100)throw new Error(`The annual interest rate must be between 0 and ${Number((PRICING.MAX_APR*100).toFixed(2))}%.`);
      await creditOperationsApi.proposePricing(token,applicationId,Number(rate),parsed);
      setMessage("Pricing proposal saved for independent review.");
      await onSaved();
    } catch(err){setMessage(err instanceof Error?err.message:"Could not save pricing proposal");}
    finally{setSaving(false);}
  };
  return <AdminCard><h3>Proposed interest and charges</h3><p style={{fontSize:12,color:"#56657A"}}>Pricing applies to the recommended amount and term saved in the business assessment, so save those first. Enter the annual simple interest rate and each additional fee. If the recommendation changes, price it again. The customer only sees terms after independent approval.</p>
    <label>Annual interest rate (%)<input type="number" min={0} max={Number((PRICING.MAX_APR*100).toFixed(2))} step="0.01" style={input} value={rate} onChange={e=>setRate(e.target.value)}/></label>
    {charges.map((charge,index)=><div key={index} style={{display:"flex",gap:8,marginTop:8}}>
      <input aria-label="Charge description" placeholder="Charge description" style={input} value={charge.label} onChange={e=>setCharges(prev=>prev.map((v,i)=>i===index?{...v,label:e.target.value}:v))}/>
      <input aria-label="Charge amount UGX" type="number" min={0} step={1} style={input} value={charge.amount} onChange={e=>setCharges(prev=>prev.map((v,i)=>i===index?{...v,amount:e.target.value}:v))}/>
      <button type="button" style={button} onClick={()=>setCharges(prev=>prev.filter((_,i)=>i!==index))}>Remove</button>
    </div>)}
    <div style={{display:"flex",gap:8,marginTop:12}}><button type="button" style={button} onClick={()=>setCharges(prev=>[...prev,{label:"",amount:""}])} disabled={charges.length>=12}>Add charge</button><button type="button" style={primary} onClick={()=>void propose()} disabled={saving}>{saving?"Saving...":"Save pricing proposal"}</button></div>
    {message&&<p role="status" style={{fontSize:12,marginTop:8}}>{message}</p>}
  </AdminCard>;
}

export function FieldOfficerCaseEnhancedScreen({ onNavigate }: Props) {
  const token = useAppContext().state.session.token;
  const selected = getCreditOperationsSelection();
  const applicationId = selected?.applicationId || "";
  const [detail, setDetail] = useState<Record<string, any> | null>(null);
  const [tab, setTab] = useState("overview");
  const [managers, setManagers] = useState<OperationsStaff[]>([]);
  const [nextAssignee, setNextAssignee] = useState("");
  const [narrative, setNarrative] = useState("");
  const [message, setMessage] = useState("");
  const [channel, setChannel] = useState<"internal" | "customer">("internal");
  const [form, setForm] = useState<Record<string, any>>({});
  const [evidenceType, setEvidenceType] = useState("storefront");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [locating, setLocating] = useState(false);

  // Uploading evidence or sending a message refreshes the case; it must not discard unsaved assessment text.
  const load = async (keepForm = false) => {
    if (!token || !applicationId) return;
    setError(null);
    try {
      const [caseData, staff] = await Promise.all([
        creditOperationsApi.caseDetail(token, applicationId),
        creditOperationsApi.staff(token, "manager"),
      ]);
      setDetail(caseData);
      setManagers(staff.staff);
      if (staff.staff.length === 1) setNextAssignee(staff.staff[0].id);
      if (keepForm) return;
      const ev = caseData.evaluations?.[0] || {};
      setForm({
        businessName: ev.business_name || "",
        businessType: ev.business_type || "",
        businessLocation: ev.business_location || "",
        yearsOperating: ev.years_operating ?? "",
        employeeCount: ev.employee_count ?? "",
        estimatedMonthlySales: ev.estimated_monthly_sales ?? "",
        estimatedStockValue: ev.estimated_stock_value ?? "",
        monthlyOperatingExpenses: ev.monthly_operating_expenses ?? "",
        existingBusinessDebt: ev.existing_business_debt ?? "",
        businessObservations: ev.business_observations || "",
        financialObservations: ev.financial_observations || "",
        characterAssessment: ev.character_assessment || "",
        repaymentCapacity: ev.repayment_capacity || "",
        risks: ev.risks || "",
        mitigatingFactors: ev.mitigating_factors || "",
        purposeAssessment: ev.purpose_assessment || "",
        recommendation: ev.recommendation || "",
        recommendedAmount: ev.recommended_amount ?? "",
        recommendedTermDays: ev.recommended_term_days ?? "",
        gpsLatitude: ev.gps_latitude ?? "",
        gpsLongitude: ev.gps_longitude ?? "",
      });
    } catch (e) { setError(e instanceof Error ? e.message : "Could not load the assigned credit case."); }
  };
  useEffect(() => { void load(); }, [token, applicationId]);

  if (!applicationId) return <AdminLayout activeScreen="admin-approval-history" onNavigate={onNavigate} title="Field Evaluation"><AdminCard>Select an assigned application from your queue.</AdminCard></AdminLayout>;
  if (!detail) return <AdminLayout activeScreen="admin-approval-history" onNavigate={onNavigate} title="Field Evaluation"><ErrorBox value={error}/>{error ? <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}><button style={primary} onClick={() => onNavigate("admin-officer-dashboard")}>My queue</button><button style={button} onClick={() => void load()}>Try again</button></div> : <AdminCard>Loading assigned application…</AdminCard>}</AdminLayout>;

  const application = detail.application || {};
  const evidence = (detail.evidence || []) as Array<Record<string, any>>;
  const messages = (detail.messages || []) as Array<Record<string, any>>;
  const events = (detail.events || []) as Array<Record<string, any>>;
  const set = (key: string, value: unknown) => setForm((current) => ({ ...current, [key]: value }));

  const saveEvaluation = async () => {
    if (!token) return;
    setBusy(true); setError(null);
    try { await creditOperationsApi.saveEvaluation(token, applicationId, form); await load(); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not save the evaluation."); }
    finally { setBusy(false); }
  };

  const captureGps = async () => {
    if (locating) return;
    setLocating(true); setError(null);
    try { const point = await captureLocation(); setForm(current => ({ ...current, gpsLatitude: point.latitude, gpsLongitude: point.longitude })); }
    catch (error) { setError(error instanceof Error ? error.message : "Could not capture the visit location."); }
    finally { setLocating(false); }
  };

  const uploadEvidence = async (file: File) => {
    if (!token) return;
    setBusy(true); setError(null);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = reject; reader.readAsDataURL(file); });
      await creditOperationsApi.uploadEvidence(token, applicationId, { evidenceType, dataUrl, gpsLatitude: form.gpsLatitude === "" ? undefined : form.gpsLatitude, gpsLongitude: form.gpsLongitude === "" ? undefined : form.gpsLongitude });
      await load(true);
    } catch (e) { setError(e instanceof Error ? e.message : "Could not upload evidence."); }
    finally { setBusy(false); }
  };

  const openEvidence = async (id: string) => {
    if (!token) return;
    try { const access = await creditOperationsApi.evidenceAccess(token, id); window.open(access.url, "_blank", "noopener,noreferrer"); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not open evidence."); }
  };

  const submitToManager = async () => {
    if (!token) return;
    if (narrative.trim().length < 40) { setError("Write at least 40 characters explaining the evidence, risks and recommendation."); return; }
    if (!nextAssignee) { setError("Select the Level 2 reviewer."); return; }
    setBusy(true); setError(null);
    try {
      await creditOperationsApi.submit(token, applicationId, { narrative: narrative.trim(), nextAssigneeId: nextAssignee, recommendedAmount: form.recommendedAmount, recommendedTermDays: form.recommendedTermDays });
      onNavigate("admin-officer-dashboard");
    } catch (e) { setError(e instanceof Error ? e.message : "Could not submit the case to Level 2."); }
    finally { setBusy(false); }
  };

  const postMessage = async () => {
    if (!token || !message.trim()) return;
    try { await creditOperationsApi.postMessage(token, applicationId, message.trim(), undefined, channel); setMessage(""); await load(true); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not post the message."); }
  };

  const tabs = ["overview", "evaluation", "evidence", "review", "thread", "timeline"];
  const labels: Record<string,string> = {overview:"Overview",evaluation:"Business assessment",evidence:"Documents & evidence",review:"Pricing & recommendation",thread:"Messages",timeline:"Decision history"};
  const fieldInputs = [["businessName","Business name"],["businessType","Business type"],["businessLocation","Business location"],["yearsOperating","Years operating"],["employeeCount","Employees"],["estimatedMonthlySales","Estimated monthly sales (UGX)"],["estimatedStockValue","Estimated stock value (UGX)"],["monthlyOperatingExpenses","Monthly operating expenses (UGX)"],["existingBusinessDebt","Existing business debt (UGX)"],["recommendedAmount","Recommended amount (UGX)"],["recommendedTermDays","Recommended term (days)"]];
  const narratives = [["businessObservations","Business observations"],["financialObservations","Financial observations"],["characterAssessment","Customer character / conduct"],["repaymentCapacity","Repayment capacity"],["risks","Risks identified"],["mitigatingFactors","Mitigating factors"],["purposeAssessment","Purpose assessment"],["recommendation","Overall recommendation"]];

  return <AdminLayout activeScreen="admin-approval-history" onNavigate={onNavigate} title="Level 1 · Field / Credit Officer">
    <AdminPageHeader title={application.applicantName || selected?.applicantName || "Credit application"} subtitle={`${applicationId.slice(0, 8)} · ${ugx(application.amount)} · ${application.purpose}`} action={<div style={{ display: "flex", gap: 8 }}><button style={button} onClick={() => { setCustomer360Id(application.applicantId); onNavigate("admin-officer-contact"); }}>Customer 360°</button><button style={button} onClick={() => onNavigate("admin-officer-dashboard")}>My queue</button></div>}/>
    <ErrorBox value={error}/>
    <div className="kx-staff-case-tabs" role="tablist" aria-label="Credit case sections">{tabs.map(item => <button key={item} role="tab" aria-selected={tab === item} className={tab === item ? "is-active" : ""} onClick={() => setTab(item)}>{labels[item]}</button>)}</div>

    {tab === "overview" && <><CreditCaseSummaryPanel detail={detail}/><AdminCard><h3 style={{ marginTop: 0 }}>Customer & application</h3>{[["Phone",application.customer?.phone],["District",application.customer?.district],["Existing occupation",application.customer?.occupation],["KYC",application.customer?.kycVerified?"Verified":"Not verified"],["Purpose",application.purpose],["Term",`${application.termDays} days`],["Status",application.status]].map(([label,value]) => <div key={label} style={{ display: "flex", justifyContent: "space-between", padding: "7px 0", borderBottom: `1px solid ${BORDER}`, fontSize: 12 }}><span style={{ color: "#56657A" }}>{label}</span><strong>{value || "—"}</strong></div>)}</AdminCard></>}

    {tab === "evaluation" && <AdminCard><h3 style={{ marginTop: 0 }}>Field evaluation</h3><div style={{ display: "grid", gridTemplateColumns: "repeat(2,minmax(0,1fr))", gap: 10 }}>{fieldInputs.map(([key,label]) => <label key={key} style={{ fontSize: 12, color: "#475569" }}>{label}<input style={{ ...input, marginTop: 5 }} value={form[key] ?? ""} onChange={(e) => set(key, e.target.value)}/></label>)}</div><div style={{ display: "grid", gridTemplateColumns: "repeat(2,minmax(0,1fr))", gap: 10, marginTop: 12 }}>{narratives.map(([key,label]) => <label key={key} style={{ fontSize: 12, color: "#475569" }}>{label}<textarea style={{ ...textarea, marginTop: 5 }} value={form[key] ?? ""} onChange={(e) => set(key, e.target.value)}/></label>)}</div><div style={{ display: "flex", gap: 8, marginTop: 12 }}><button type="button" style={button} disabled={locating || busy} onClick={() => void captureGps()}>{locating ? "Finding visit location…" : "Capture visit GPS"}</button><button style={primary} disabled={busy} onClick={() => void saveEvaluation()}>{busy ? "Saving…" : "Save evaluation draft"}</button></div>{form.gpsLatitude !== "" && form.gpsLatitude != null && form.gpsLongitude !== "" && form.gpsLongitude != null && <div style={{ marginTop: 6, fontSize: 11, color: "#56657A" }}>GPS: {Number(form.gpsLatitude).toFixed(6)}, {Number(form.gpsLongitude).toFixed(6)}</div>}</AdminCard>}

    {tab === "evidence" && <AdminCard><h3 style={{ marginTop: 0 }}>Supporting evidence</h3><p style={{ fontSize: 12, color: "#56657A" }}>Field supporting evidence is optional. Upload relevant items to support your evaluation.</p><div style={{ display: "flex", gap: 8, marginBottom: 12 }}><select style={{ ...input, maxWidth: 250 }} value={evidenceType} onChange={(e) => setEvidenceType(e.target.value)}>{["storefront","business_interior","stock","equipment","licence","supplier_invoice","applicant_at_business","other"].map((item) => <option key={item} value={item}>{item.replace(/_/g, " ")}</option>)}</select><label style={{ ...primary, display: "inline-flex", gap: 7, alignItems: "center" }}><Upload size={14}/>{busy ? "Uploading…" : "Upload evidence"}<input hidden type="file" accept="image/jpeg,image/png,image/webp" capture="environment" disabled={busy} onChange={(e) => { const file=e.target.files?.[0]; if(file) void uploadEvidence(file); e.currentTarget.value=""; }}/></label></div><div style={{ display: "grid", gridTemplateColumns: "repeat(3,minmax(0,1fr))", gap: 9 }}>{evidence.map((item) => <button key={item.id} style={{ ...button, textAlign: "left" }} onClick={() => void openEvidence(String(item.id))}><Camera size={16} color={GREEN}/><div style={{ marginTop: 5, fontSize: 12, fontWeight: 700 }}>{String(item.evidence_type).replace(/_/g, " ")}</div><div style={{ fontSize: 10, color: "#56657A", marginTop: 3 }}>{Math.round(Number(item.bytes || 0)/1024)} KB · {fmt(item.created_at)}</div></button>)}</div></AdminCard>}

    {tab === "review" && <><OfficerPricingForm token={token} applicationId={applicationId} saved={(detail.pricingProposals || []).find((item: Record<string, any>) => item.status === "proposed")} onSaved={() => load(true)}/><AdminCard><h3 style={{ marginTop: 0 }}>Officer recommendation & escalation</h3><p style={{ fontSize: 12, color: "#56657A" }}>Your narrative becomes part of the permanent credit audit trail. The manager and final approver will see the system underwriting separately from your judgement.</p><textarea style={textarea} value={narrative} onChange={(e) => setNarrative(e.target.value)} placeholder="Explain evidence considered, affordability, risks, mitigants and why you recommend the amount/term…"/><label style={{ display: "block", fontSize: 12, color: "#475569", marginTop: 10 }}>Level 2 reviewer<select style={{ ...input, marginTop: 5 }} value={nextAssignee} onChange={(e) => setNextAssignee(e.target.value)}><option value="">Select Level 2 reviewer…</option>{managers.map((staff) => <option key={staff.id} value={staff.id}>{staff.fullName} · {staff.activeCases} active</option>)}</select></label><button style={{ ...primary, marginTop: 10 }} disabled={busy} onClick={() => void submitToManager()}>{busy ? "Submitting…" : "Submit to Level 2"}</button></AdminCard></>}

    {tab === "thread" && <AdminCard><h3 style={{ marginTop: 0 }}>Application communication</h3><div style={{ display: "flex", gap: 7, marginBottom: 10 }}><button style={channel === "internal" ? primary : button} onClick={() => setChannel("internal")}>Internal reviewers</button><button style={channel === "customer" ? primary : button} onClick={() => setChannel("customer")}>Customer-visible</button><button style={button} onClick={() => void load(true)}><RefreshCw size={13}/> Refresh</button></div><div style={{ maxHeight: 280, overflowY: "auto" }}>{messages.filter((item) => item.message_type === channel).map((item) => <div key={item.id} style={{ padding: "8px 0", borderBottom: `1px solid ${BORDER}` }}><strong style={{ fontSize: 11 }}>{item.sender_name} · {item.sender_role}</strong><div style={{ fontSize: 12, marginTop: 3 }}>{item.content}</div><div style={{ color: "#5B6B80", fontSize: 10 }}>{fmt(item.created_at)}</div></div>)}</div><textarea style={{ ...textarea, minHeight: 64, marginTop: 10 }} value={message} onChange={(e) => setMessage(e.target.value)} placeholder={channel === "internal" ? "Message another reviewer…" : "Send an update to the customer…"}/><button style={{ ...primary, marginTop: 8 }} onClick={() => void postMessage()}><Send size={14}/> Send</button></AdminCard>}

    {tab === "timeline" && <AdminCard><h3 style={{ marginTop: 0 }}>Permanent workflow history</h3>{events.map((item) => <div key={item.id} style={{ display: "grid", gridTemplateColumns: "150px 1fr", gap: 12, padding: "9px 0", borderBottom: `1px solid ${BORDER}` }}><div style={{ fontSize: 11, color: "#56657A" }}>{fmt(item.created_at)}</div><div><strong style={{ fontSize: 12 }}>{item.event_type}</strong><div style={{ fontSize: 11, color: "#56657A" }}>{item.actor_name || "System"}</div></div></div>)}</AdminCard>}
  </AdminLayout>;
}
