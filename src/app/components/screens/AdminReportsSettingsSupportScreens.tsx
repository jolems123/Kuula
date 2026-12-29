import { ListSearch } from "../ListSearch";
/**
 * A8.1-A8.5 Reports | A9.1-A9.10 Settings | A10.1-A10.4 Support
 */

import React, { useState, useEffect } from "react";
import { Download, Send, Plus, Trash2, Check, Pencil, RotateCcw } from "lucide-react";
import { AdminLayout, AdminPageHeader, AdminCard, StatCard } from "../AdminLayout";
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from "recharts";
import { useTranslation } from "react-i18next";
import { useAppContext } from "../../context/AppContext";
import { api } from "../../api/client";
import type { StaffMember } from "../../api/types";
import type { InvestorReport } from "../../api/types-compat";
import { formatUGX } from "../../lib/export";
import { exportInvestorReportPdf, exportInvestorReportExcel, exportInvestorReportWord, exportInvestorFundingOverviewPdf } from "../../lib/investorReport";

interface Props { onNavigate: (s: string) => void; }

// Shared loader for the live investor report (all figures computed from Postgres).
function useInvestorReport(range?: { start?: string; end?: string }) {
  const { state } = useAppContext();
  const token = state.session.token;
  const [report, setReport] = useState<InvestorReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  useEffect(() => {
    if (!token) { setLoading(false); return; }
    let active = true;
    setLoading(true); setError(false);
    api.getInvestorReport(token, range)
      .then((r) => { if (active) setReport(r); })
      .catch(() => { if (active) { setReport(null); setError(true); } })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [token, range?.start, range?.end]);
  return { report, loading, error };
}

type ReportPeriod = "today" | "week" | "month" | "quarter" | "year" | "all" | "custom";
function selectedRange(period: ReportPeriod, customStart: string, customEnd: string) {
  if (period === "all") return {};
  if (period === "custom") return { start: customStart || undefined, end: customEnd || undefined };
  const now = new Date(); const end = now.toISOString().slice(0, 10); const start = new Date(now);
  if (period === "today") return { start: end, end };
  if (period === "week") start.setDate(now.getDate() - ((now.getDay() + 6) % 7));
  if (period === "month") start.setDate(1);
  if (period === "quarter") { start.setMonth(Math.floor(now.getMonth() / 3) * 3, 1); }
  if (period === "year") start.setMonth(0, 1);
  return { start: start.toISOString().slice(0, 10), end };
}

// A8.1
export function AdminReportsDashboardScreen({ onNavigate }: Props) {
  const [period, setPeriod] = useState<ReportPeriod>("month");
  const [customStart, setCustomStart] = useState("");
  const [customEnd, setCustomEnd] = useState("");
  const [format, setFormat] = useState<"pdf" | "xlsx" | "docx">("pdf");
  const range = selectedRange(period, customStart, customEnd);
  const invalidRange = Boolean(range.start && range.end && range.start > range.end);
  const { report, loading, error } = useInvestorReport(invalidRange ? { start: "invalid", end: "invalid" } : range);
  const generate = async () => {
    if (!report || invalidRange) return;
    if (format === "pdf") await exportInvestorReportPdf(report);
    else if (format === "xlsx") exportInvestorReportExcel(report);
    else await exportInvestorReportWord(report);
  };
  const chart = (report?.monthly ?? []).map((m) => ({ m: m.month, disbursed: m.disbursed / 1_000_000, collected: m.collected / 1_000_000 }));
  return (
    <AdminLayout activeScreen="admin-reports" onNavigate={onNavigate} title="Financial Reports">
      <AdminPageHeader title="Financial Reports" subtitle="Live financial performance from Kuula's ledger" />
      <AdminCard style={{ marginBottom: 16 }}>
        <div style={{ display:"flex",gap:10,alignItems:"end",flexWrap:"wrap" }}>
          <label style={{ fontSize:12,fontWeight:600 }}>Period<select value={period} onChange={event=>setPeriod(event.target.value as ReportPeriod)} style={{ display:"block",marginTop:5,height:38,border:"1px solid #CBD5E1",borderRadius:8,padding:"0 10px" }}>{[["today","Today"],["week","This week"],["month","This month"],["quarter","This quarter"],["year","This year"],["all","All time"],["custom","Custom range"]].map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label>
          {period === "custom" && <><label style={{ fontSize:12,fontWeight:600 }}>Start<input type="date" value={customStart} onChange={e=>setCustomStart(e.target.value)} style={{ display:"block",marginTop:5,height:36,border:"1px solid #CBD5E1",borderRadius:8,padding:"0 8px" }}/></label><label style={{ fontSize:12,fontWeight:600 }}>End<input type="date" value={customEnd} onChange={e=>setCustomEnd(e.target.value)} style={{ display:"block",marginTop:5,height:36,border:"1px solid #CBD5E1",borderRadius:8,padding:"0 8px" }}/></label></>}
          <label style={{ fontSize:12,fontWeight:600 }}>Format<select value={format} onChange={event=>setFormat(event.target.value as typeof format)} style={{ display:"block",marginTop:5,height:38,border:"1px solid #CBD5E1",borderRadius:8,padding:"0 10px" }}><option value="pdf">PDF</option><option value="xlsx">Excel (.xlsx)</option><option value="docx">Word (.docx)</option></select></label>
          <button onClick={()=>void generate()} disabled={loading || !report || invalidRange} style={{ minHeight:38,padding:"8px 16px",border:0,borderRadius:8,background:"#1768B5",color:"white",fontWeight:700,cursor:"pointer" }}><Download size={14} style={{ verticalAlign:"middle",marginRight:6 }}/>Generate Internal Report</button>
          <button onClick={() => report && void exportInvestorFundingOverviewPdf(report)} disabled={loading || !report || invalidRange}
            style={{ minHeight:38,padding:"8px 16px",border:"1px solid #1768B5",borderRadius:8,background:"white",color:"#1768B5",fontWeight:700,cursor:"pointer" }}>
            <Download size={14} style={{ verticalAlign:"middle", marginRight:6 }}/>Funding Overview (No Customer Data)
          </button>
        </div>
        {invalidRange && <p role="alert" style={{ color:"#B91C1C",fontSize:12 }}>Start date must be on or before end date.</p>}
      </AdminCard>
      {loading ? (
        <div style={{ textAlign:"center",padding:"48px 0",color:"#5B6B80",fontSize:13 }}>Loading live figures…</div>
      ) : error || !report ? (
        <div style={{ textAlign:"center",padding:"48px 0",color:"#5B6B80",fontSize:13 }}>Reports are unavailable right now.</div>
      ) : (
      <>
      <div style={{ display:"flex",gap:14,marginBottom:20 }}>
        <StatCard label="Total Collected" value={formatUGX(report.revenue.totalCollected)} color="#178654" icon={<></>}/>
        <StatCard label="Principal Disbursed" value={formatUGX(report.loans.disbursedPrincipal)} color="#1768B5" icon={<></>}/>
        <StatCard label="Realized Interest" value={formatUGX(report.revenue.realizedInterest)} color="#8B5CF6" icon={<></>}/>
        <StatCard label="Default Rate" value={`${report.ratios.defaultRatePct}%`} color="#EF4444" icon={<></>}/>
      </div>
      <div style={{ display:"grid",gridTemplateColumns:"2fr 1fr",gap:16 }}>
        <AdminCard>
          <h3 style={{ fontSize:14,fontWeight:700,margin:"0 0 16px" }}>Monthly Disbursed vs Collected (UGX Millions)</h3>
          <ResponsiveContainer width="100%" height={220}>
            <BarChart data={chart}>
              <CartesianGrid strokeDasharray="3 3" stroke="#F1F5F9"/>
              <XAxis dataKey="m" tick={{ fontSize:11,fill:"#94A3B8" }} axisLine={false} tickLine={false}/>
              <YAxis tick={{ fontSize:11,fill:"#94A3B8" }} axisLine={false} tickLine={false}/>
              <Tooltip formatter={(value) => Number(value).toLocaleString("en-UG", { maximumFractionDigits: 3 })} contentStyle={{ borderRadius:8,border:"none",boxShadow:"0 4px 12px rgba(0,0,0,.1)" }}/>
              <Bar key="disbursed" dataKey="disbursed" fill="#1768B5" radius={[4,4,0,0]} name="Disbursed (M)"/>
              <Bar key="collected" dataKey="collected" fill="#178654" radius={[4,4,0,0]} name="Collected (M)"/>
            </BarChart>
          </ResponsiveContainer>
        </AdminCard>
        <AdminCard>
          <h3 style={{ fontSize:14,fontWeight:700,margin:"0 0 14px" }}>Performance Ratios</h3>
          {[["Repayment Rate",`${report.ratios.repaymentRatePct}%`,"#12703F"],["Default Rate",`${report.ratios.defaultRatePct}%`,"#B42318"],["Portfolio at Risk",`${report.ratios.parPct}%`,"#B45309"]].map(([l,v,c])=>(
            <div key={l} style={{ display:"flex",justifyContent:"space-between",padding:"9px 0",borderBottom:"1px solid #F8FAFC" }}>
              <span style={{ fontSize:12,color:"#56657A" }}>{l}</span>
              <span style={{ fontSize:13,fontWeight:800,color:c as string }}>{v}</span>
            </div>
          ))}
        </AdminCard>
      </div>
      </>
      )}
    </AdminLayout>
  );
}

// A9.1
export function AdminNotifTemplatesScreen({ onNavigate }: Props) {
  const TEMPLATES = ["Loan Approved SMS","Loan Rejected SMS","Payment Due Reminder","Overdue Loan Alert","Welcome Message","OTP Verification"];
  const [active, setActive] = useState(0);
  const [body, setBody] = useState("Dear {{name}}, your loan of {{amount}} has been approved and disbursed to {{method}}. Due date: {{due_date}}. Ref: {{loan_ref}}. Kuula Microfinance.");
  return (
    <AdminLayout activeScreen="admin-notif-templates" onNavigate={onNavigate} title="Notification Templates">
      <AdminPageHeader title="Notification Templates" subtitle="Edit SMS and email message templates"/>
      <div style={{ display:"grid",gridTemplateColumns:"220px 1fr",gap:16 }}>
        <div style={{ display:"flex",flexDirection:"column",gap:4 }}>
          {TEMPLATES.map((t,i)=>(
            <button key={t} onClick={()=>setActive(i)} style={{ padding:"10px 14px",borderRadius:10,border:"none",cursor:"pointer",textAlign:"left",fontSize:12,fontWeight:active===i?700:500,background:active===i?"#F1F7FC":"white",color:active===i?"#1768B5":"#374151",boxShadow:"0 1px 3px rgba(0,0,0,0.04)" }}>{t}</button>
          ))}
        </div>
        <AdminCard>
          <h3 style={{ fontSize:14,fontWeight:700,margin:"0 0 4px" }}>{TEMPLATES[active]}</h3>
          <p style={{ fontSize:11,color:"#5B6B80",margin:"0 0 16px" }}>Available variables: {"{{name}}, {{amount}}, {{method}}, {{due_date}}, {{loan_ref}}"}</p>
          <label style={{ fontSize:12,fontWeight:600,color:"#374151",display:"block",marginBottom:6 }}>Message Body</label>
          <textarea value={body} onChange={(e)=>setBody(e.target.value)} rows={5} style={{ width:"100%",borderRadius:10,border:"1.5px solid #E5E7EB",padding:"10px 12px",fontSize:13,outline:"none",boxSizing:"border-box",resize:"none" }}/>
          <div style={{ display:"flex",justifyContent:"space-between",alignItems:"center",marginTop:8 }}>
            <span style={{ fontSize:11,color:"#5B6B80" }}>{body.length} / 160 chars</span>
            <div style={{ display:"flex",gap:8 }}>
              <button style={{ padding:"8px 14px",borderRadius:8,background:"#F0FDF4",color:"#12703F",border:"none",fontSize:12,fontWeight:600,cursor:"pointer" }}>Send Test</button>
              <button style={{ padding:"8px 14px",borderRadius:8,background:"#1768B5",color:"white",border:"none",fontSize:12,fontWeight:600,cursor:"pointer" }}>Save Template</button>
            </div>
          </div>
        </AdminCard>
      </div>
    </AdminLayout>
  );
}

// A9.8
const INVITABLE_ROLES: Array<{ value: string; label: string }> = [
  { value: "administrator", label: "Administrator" },
  { value: "loan_officer", label: "Loan Officer" },
  { value: "credit_manager", label: "Credit Manager" },
  { value: "final_approver", label: "Final Approver" },
  { value: "kyc_officer", label: "KYC / Compliance Officer" },
  { value: "finance", label: "Finance / Reconciliation" },
  { value: "collections", label: "Collections Officer" },
  { value: "support", label: "Customer Support" },
];

const STAFF_ROLE_AUTHORITY: Record<string, string> = {
  super_admin: "Staff management, credit decisions and controlled Finance operations",
  administrator: "Administration and operational approvals (not independent payout approval on own cases)",
  admin: "Legacy administrator; verify least-privilege assignment",
  loan_officer: "Level 1 · business and credit assessment; no final loan approval",
  officer: "Level 1 · business and credit assessment",
  credit_manager: "Level 2 · credit review and recommendation",
  manager: "Level 2 · credit review and recommendation",
  final_approver: "Level 3 · final credit decision; no disbursement release",
  finance: "Finance · independent payout release and reconciliation; no credit decision",
  kyc_officer: "KYC and compliance verification only",
  collections: "Repayment and collections management",
  support: "Customer service and support",
};
const STAFF_ROLE_LABELS: Record<string, string> = {
  super_admin: "Super Admin",
  ...Object.fromEntries(INVITABLE_ROLES.map((r) => [r.value, r.label])),
  admin: "Administrator",
  manager: "Manager",
  officer: "Officer",
};

const EDITABLE_ROLE_BY_LEGACY_ROLE: Record<string, string> = {
  admin: "administrator",
  manager: "credit_manager",
  officer: "loan_officer",
};

export function AdminStaffManagementScreen({ onNavigate }: Props) {
  const { state } = useAppContext();
  const token = state.session.token;
  const [staff, setStaff] = useState<StaffMember[]>([]);
  const [staffSearch,setStaffSearch]=useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [showInvite, setShowInvite] = useState(false);
  const [inviteName, setInviteName] = useState("");
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState("loan_officer");
  const [inviting, setInviting] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [editing, setEditing] = useState<StaffMember | null>(null);
  const [editName, setEditName] = useState("");
  const [editEmail, setEditEmail] = useState("");
  const [editRole, setEditRole] = useState("loan_officer");
  const [editReason, setEditReason] = useState("");
  const [resetting, setResetting] = useState<StaffMember | null>(null);
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [pendingAction, setPendingAction] = useState<{ kind: "deactivate" | "reactivate" | "delete"; member: StaffMember } | null>(null);

  useEffect(() => {
    if (!editing && !pendingAction) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") { setEditing(null); setPendingAction(null); }
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [editing, pendingAction]);

  const load = async () => {
    if (!token) return;
    setLoading(true); setError("");
    try {
      const r = await api.listStaff(token);
      setStaff(r.staff);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load staff accounts.");
    } finally { setLoading(false); }
  };

  useEffect(() => { void load(); }, [token]);

  const invite = async () => {
    if (!token) return;
    setError(""); setNotice("");
    if (inviteName.trim().length < 2) { setError("Enter the staff member's full name."); return; }
    if (!inviteEmail.trim()) { setError("Enter the staff member's work email address."); return; }
    setInviting(true);
    try {
      await api.inviteStaff(token, { fullName: inviteName.trim(), email: inviteEmail.trim().toLowerCase(), role: inviteRole });
      setNotice(`${inviteEmail.trim()} has been added. They create a password from staff sign-up, then you approve their access.`);
      setInviteName(""); setInviteEmail(""); setInviteRole("loan_officer"); setShowInvite(false);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not send the invitation.");
    } finally { setInviting(false); }
  };

  const deactivate = async (member: StaffMember) => {
    if (!token) return;
    setBusyId(member.id); setError(""); setNotice("");
    try {
      await api.deactivateStaff(token, member.id);
      setNotice(`${member.fullName} has been deactivated.`);
      setPendingAction(null);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not deactivate this account.");
    } finally { setBusyId(null); }
  };

  const beginEdit = (member: StaffMember) => {
    setEditing(member);
    setEditName(member.fullName);
    setEditEmail(member.email || "");
    setEditRole(EDITABLE_ROLE_BY_LEGACY_ROLE[member.role] ?? member.role);
    setEditReason("");
    setError(""); setNotice("");
  };
  const saveEdit = async () => {
    if (!token || !editing) return;
    if (editName.trim().length < 2) { setError("Enter the staff member's full name."); return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(editEmail.trim())) { setError("Enter a valid work email address."); return; }
    const changedRole = editRole !== editing.role;
    const changedEmail = editEmail.trim().toLowerCase() !== (editing.email || "").toLowerCase();
    if ((changedRole || changedEmail) && editReason.trim().length < 10) { setError("Explain why the role or email is changing (at least 10 characters)."); return; }
    if (editing.status === "active" && (changedRole || changedEmail) &&
        !window.confirm("This will immediately revoke the staff member's sessions and require explicit new approval before they can sign in. Continue?")) return;
    setBusyId(editing.id); setError(""); setNotice("");
    try {
      const result = await api.updateStaff(token, editing.id, { fullName: editName.trim(), email: editEmail.trim(), role: editRole, reason: editReason.trim() });
      setNotice(result.requiresApproval ? `${editName.trim()} has been suspended pending a fresh identity and role approval. Existing sessions were revoked.` : `${editName.trim()} has been updated.`);
      setEditing(null); setEditReason(""); await load();
    }
    catch (e) { setError(e instanceof Error ? e.message : "Could not update this account."); }
    finally { setBusyId(null); }
  };
  const reactivate = async (member: StaffMember) => {
    if (!token) return;
    setBusyId(member.id); setError(""); setNotice("");
    try { await api.reactivateStaff(token, member.id); setNotice(`${member.fullName} has been reactivated.`); setPendingAction(null); await load(); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not reactivate this account."); }
    finally { setBusyId(null); }
  };
  const deleteAccount = async (member: StaffMember) => {
    if (!token) return;
    setBusyId(member.id); setError(""); setNotice("");
    try { await api.deleteStaff(token, member.id); setNotice(`${member.fullName}'s account was permanently deleted.`); setPendingAction(null); await load(); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not delete this account."); }
    finally { setBusyId(null); }
  };

  const approve = async (member: StaffMember) => {
    if (!token) return;
    const reason = window.prompt(`Confirm independent identity verification and approval for ${member.fullName} (${member.email}), role: ${STAFF_ROLE_LABELS[member.role] ?? member.role}. Record evidence or verification reference (at least 10 characters):`);
    if (reason === null) return;
    if (reason.trim().length < 10) { setError("Record how the staff identity and proposed role were verified (at least 10 characters)."); return; }
    if (!window.confirm(`Approve access for ${member.fullName} as ${STAFF_ROLE_LABELS[member.role] ?? member.role}? This grants the permissions listed on the staff card.`)) return;
    setBusyId(member.id); setError(""); setNotice("");
    try { await api.approveStaff(token, member.id, reason.trim()); setNotice(`${member.fullName} has been approved for the recorded role and can now sign in.`); await load(); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not approve staff access."); }
    finally { setBusyId(null); }
  };

  const resetPassword = async () => {
    if (!token || !resetting) return;
    if (newPassword !== confirmPassword) { setError("Passwords do not match."); return; }
    setBusyId(resetting.id); setError(""); setNotice("");
    try {
      await api.resetStaffPassword(token, resetting.id, newPassword);
      setNotice(`Password changed for ${resetting.fullName}. Their sessions have been revoked.`);
      setResetting(null); setNewPassword(""); setConfirmPassword("");
      await load();
    } catch (e) { setError(e instanceof Error ? e.message : "Could not reset password."); }
    finally { setBusyId(null); }
  };

  const statusStyle = (status: StaffMember["status"]) => status === "active"
    ? { color: "#12703F", background: "#F0FDF4" }
    : status === "invited" || status === "pending_approval"
      ? { color: "#9B7410", background: "#FFF6DE" }
      : { color: "#5B6B80", background: "#F3F4F6" };

  return (
    <AdminLayout activeScreen="admin-staff" onNavigate={onNavigate} title="Staff Management">
      <AdminPageHeader title="Staff Management" subtitle={`${staff.length} staff account${staff.length === 1 ? "" : "s"}`}
        action={<button onClick={() => setShowInvite((v) => !v)} style={{ padding:"8px 14px",borderRadius:8,background:"#1768B5",color:"white",border:"none",fontSize:12,fontWeight:600,cursor:"pointer",display:"flex",alignItems:"center",gap:6 }}><Plus size={14}/>Add staff</button>}
      />
      {showInvite && (
        <AdminCard style={{ marginBottom: 14 }}>
          <h3 style={{ fontSize:14,fontWeight:700,margin:"0 0 6px" }}>Add a staff member</h3>
          <p style={{ fontSize:12,color:"#56657A",margin:"0 0 14px" }}>Add their work email and role. They choose a password on staff sign-up. Confirm their identity, then approve access below. No signup code is required.</p>
          <div style={{ display:"grid",gridTemplateColumns:"repeat(auto-fit, minmax(min(100%, 180px), 1fr))",gap:12 }}>
            <div>
              <label style={{ display:"block",fontSize:11,fontWeight:700,color:"#42556C",marginBottom:5 }}>Full name</label>
              <input aria-label="Full name" value={inviteName} onChange={(e)=>setInviteName(e.target.value)} placeholder="e.g. Alice Kabanda" style={{ width:"100%",height:42,padding:"0 12px",borderRadius:10,border:"1px solid #D5DFEB" }}/>
            </div>
            <div>
              <label style={{ display:"block",fontSize:11,fontWeight:700,color:"#42556C",marginBottom:5 }}>Work email address</label>
              <input aria-label="Work email address" value={inviteEmail} onChange={(e)=>setInviteEmail(e.target.value)} type="email" placeholder="staff@kuulapp.com" style={{ width:"100%",height:42,padding:"0 12px",borderRadius:10,border:"1px solid #D5DFEB" }}/>
            </div>
            <div>
              <label style={{ display:"block",fontSize:11,fontWeight:700,color:"#42556C",marginBottom:5 }}>Role</label>
              <select aria-label="Role" value={inviteRole} onChange={(e)=>setInviteRole(e.target.value)} style={{ width:"100%",height:42,padding:"0 12px",borderRadius:10,border:"1px solid #D5DFEB",background:"white" }}>
                {INVITABLE_ROLES.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
              </select>
            </div>
          </div>
          <button onClick={invite} disabled={inviting} style={{ marginTop:14,padding:"10px 18px",borderRadius:10,background:"linear-gradient(135deg,#1768B5,#103B70)",color:"white",border:"none",fontSize:13,fontWeight:700,cursor:"pointer" }}>
            {inviting ? "Adding staff…" : "Add staff member"}
          </button>
        </AdminCard>
      )}
      {editing && <div className="kx-staff-modal-backdrop" role="presentation" onMouseDown={() => setEditing(null)}>
        <section className="kx-staff-modal" role="dialog" aria-modal="true" aria-labelledby="edit-staff-title" onMouseDown={(event) => event.stopPropagation()}>
          <div className="kx-staff-modal__head"><div><h3 id="edit-staff-title">Edit staff profile</h3><p>Changing the role or work email of an active member revokes their sessions immediately and requires a new approval.</p></div><button type="button" className="kx-icon-btn" onClick={() => setEditing(null)} aria-label="Close edit staff form">×</button></div>
          <div className="kx-staff-modal__fields"><label>Full name<input aria-label="Staff full name" value={editName} onChange={e=>setEditName(e.target.value)} autoFocus /></label><label>Work email<input aria-label="Staff email" type="email" value={editEmail} onChange={e=>setEditEmail(e.target.value)} /></label><label>Role<select aria-label="Staff role" value={editRole} onChange={e=>setEditRole(e.target.value)}>{INVITABLE_ROLES.map(role=><option key={role.value} value={role.value}>{role.label}</option>)}</select></label></div>
          <div className="kx-staff-modal__fields"><label>Reason for role or email change<textarea aria-label="Reason for staff permission change" value={editReason} onChange={e=>setEditReason(e.target.value)} rows={3} placeholder="Required for role and email changes; retained in audit history" /></label></div>{error && <p role="alert" style={{ fontSize:13,color:"#B42318",margin:"12px 0 0" }}>{error}</p>}<div className="kx-staff-modal__actions"><button className="kx-btn kx-btn--primary" onClick={()=>void saveEdit()} disabled={busyId===editing.id}>{busyId===editing.id ? "Saving…" : "Save changes"}</button><button className="kx-btn kx-btn--secondary" onClick={()=>setEditing(null)}>Cancel</button></div>
        </section>
      </div>}
      {pendingAction && <div className="kx-staff-modal-backdrop" role="presentation" onMouseDown={() => setPendingAction(null)}>
        <section className="kx-staff-modal kx-staff-modal--confirm" role="dialog" aria-modal="true" aria-labelledby="staff-action-title" onMouseDown={(event) => event.stopPropagation()}>
          <div className="kx-staff-modal__head"><div><h3 id="staff-action-title">{pendingAction.kind === "delete" ? (pendingAction.member.status === "invited" ? "Cancel staff invitation?" : "Delete staff account?") : pendingAction.kind === "deactivate" ? "Deactivate staff account?" : "Reactivate staff account?"}</h3><p>{pendingAction.member.fullName}</p></div><button type="button" className="kx-icon-btn" onClick={() => setPendingAction(null)} aria-label="Close confirmation">×</button></div>
          <p className="kx-staff-modal__message">{pendingAction.kind === "delete" ? (pendingAction.member.status === "invited" ? "This cancels the invitation before activation. The audit record is retained." : "This permanently removes the staff member’s sign-in details and staff-directory entry. Their audit records are retained. This cannot be undone.") : pendingAction.kind === "deactivate" ? "Their current sessions will end immediately. You can reactivate the account later." : "They will regain access using their existing staff credentials."}</p>
          {error && <p role="alert" style={{ fontSize:13,color:"#B42318",margin:"12px 0 0" }}>{error}</p>}
          <div className="kx-staff-modal__actions"><button className={pendingAction.kind === "delete" ? "kx-btn kx-btn--danger" : "kx-btn kx-btn--primary"} onClick={() => void (pendingAction.kind === "delete" ? deleteAccount(pendingAction.member) : pendingAction.kind === "deactivate" ? deactivate(pendingAction.member) : reactivate(pendingAction.member))} disabled={busyId===pendingAction.member.id}>{busyId===pendingAction.member.id ? "Working…" : pendingAction.kind === "delete" ? (pendingAction.member.status === "invited" ? "Cancel invitation" : "Delete account") : pendingAction.kind === "deactivate" ? "Deactivate account" : "Reactivate account"}</button><button className="kx-btn kx-btn--secondary" onClick={() => setPendingAction(null)}>Cancel</button></div>
        </section>
      </div>}
      {resetting && <div className="kx-staff-modal-backdrop" role="presentation" onMouseDown={() => { setResetting(null); setNewPassword(""); setConfirmPassword(""); }}>
        <section className="kx-staff-modal" role="dialog" aria-modal="true" aria-labelledby="change-staff-password-title" onMouseDown={(event) => event.stopPropagation()}>
          <div className="kx-staff-modal__head"><div><h3 id="change-staff-password-title">{resetting.status === "pending_approval" ? "Set pending staff password" : "Change staff password"}</h3><p>{resetting.fullName}</p></div><button type="button" className="kx-icon-btn" onClick={() => { setResetting(null); setNewPassword(""); setConfirmPassword(""); }} aria-label="Close password form">×</button></div>
          <p className="kx-staff-modal__message">{resetting.status === "pending_approval" ? "This sets a replacement password but does not activate the account. Approve staff access separately after confirming the staff member’s identity." : "Set a strong replacement password. The old password cannot be viewed, and all current sessions for this staff member will be signed out."}</p>
          <div className="kx-staff-modal__fields" style={{marginTop:18}}><label>New password<input autoComplete="new-password" type="password" value={newPassword} onChange={e=>setNewPassword(e.target.value)} autoFocus /></label><label>Confirm new password<input autoComplete="new-password" type="password" value={confirmPassword} onChange={e=>setConfirmPassword(e.target.value)} /></label></div>
          {error && <p role="alert" style={{ fontSize:13,color:"#B42318",margin:"12px 0 0" }}>{error}</p>}
          <div className="kx-staff-modal__actions"><button className="kx-btn kx-btn--primary" disabled={busyId===resetting.id||!newPassword||!confirmPassword} onClick={()=>void resetPassword()}>{busyId===resetting.id ? "Saving…" : resetting.status === "pending_approval" ? "Set password" : "Change password"}</button><button className="kx-btn kx-btn--secondary" onClick={()=>{setResetting(null);setNewPassword("");setConfirmPassword("");}}>Cancel</button></div>
        </section>
      </div>}
      {notice && <p role="status" style={{ fontSize:12,color:"#15864E",margin:"0 0 12px" }}>{notice}</p>}
      {error && <p role="alert" style={{ fontSize:12,color:"#DC4C4C",margin:"0 0 12px" }}>{error}</p>}
      <ListSearch value={staffSearch} onChange={setStaffSearch} placeholder="Search staff name, email, phone, role or status" />
      {loading ? (
        <AdminCard><p style={{ fontSize:13,color:"#56657A",margin:0 }}>Loading staff accounts…</p></AdminCard>
      ) : (
        <div style={{ display:"flex",flexDirection:"column",gap:12 }}>
          {staff.filter(s=>[s.fullName,s.email,s.phone,s.role,s.status].some(v=>String(v||"").toLowerCase().includes(staffSearch.trim().toLowerCase()))).map((s)=>(
            <AdminCard key={s.id}>
              <div style={{ display:"flex",alignItems:"center",gap:14,flexWrap:"wrap" }}>
                <div style={{ width:44,height:44,borderRadius:22,background:"linear-gradient(135deg,#1768B5,#103B70)",display:"flex",alignItems:"center",justifyContent:"center" }}>
                  <span style={{ fontSize:16,fontWeight:700,color:"white" }}>{(s.fullName || "KU").split(" ").map(n=>n[0]).join("").slice(0,2).toUpperCase()}</span>
                </div>
                <div style={{ flex:1 }}>
                  <p style={{ fontSize:14,fontWeight:700,color:"#0F172A",margin:0 }}>{s.fullName}</p>
                  <p style={{ fontSize:12,color:"#56657A",margin:"2px 0 0" }}>{STAFF_ROLE_LABELS[s.role] ?? s.role} · {s.phone || s.email || "—"}</p>
                  <p style={{ fontSize:11,color:"#5B6B80",margin:"2px 0 0" }}>Added {new Date(s.createdAt).toLocaleDateString("en-UG", { month:"short", day:"numeric", year:"numeric" })}</p>
                  <p style={{ fontSize:13,color:"#426756",margin:"7px 0 0",lineHeight:1.45 }}>{STAFF_ROLE_AUTHORITY[s.role] || "Staff access based on assigned role"}</p>
                  {s.status === "invited" && <p style={{ fontSize:13,color:"#997012",margin:"5px 0 0" }}>Awaiting staff password setup. No approval has been granted.</p>}
                  {s.status === "pending_approval" && <p style={{ fontSize:13,color:"#997012",margin:"5px 0 0" }}>Access blocked until Super Admin verifies identity and approves the role.</p>}
                  {s.status === "deactivated" && <p style={{ fontSize:13,color:"#8a3f3f",margin:"5px 0 0" }}>No active staff access.</p>}
                </div>
                <div style={{ display:"flex",gap:8,alignItems:"center",flexWrap:"wrap" }}>
                  <span style={{ fontSize:11,fontWeight:700,padding:"3px 10px",borderRadius:20,textTransform:"capitalize",...statusStyle(s.status) }}>{s.status.replace(/_/g, " ")}</span>
                  {s.status === "pending_approval" && <button className="kx-btn kx-btn--primary" onClick={() => void approve(s)} disabled={busyId === s.id}>Verify & approve access</button>}
                  {s.role !== "super_admin" && s.status !== "deactivated" && <button onClick={()=>beginEdit(s)} disabled={busyId===s.id} style={{ padding:"6px 10px",borderRadius:8,border:"1px solid #CBD5E1",background:"white",cursor:"pointer",display:"flex",gap:5 }}><Pencil size={12}/>Edit</button>}
                  {s.status === "active" && s.role !== "super_admin" && <button className="kx-btn kx-btn--secondary" onClick={()=>{setResetting(s);setNewPassword("");setConfirmPassword("");setError("");}} disabled={busyId===s.id}>Change password</button>}
                  {s.status === "deactivated" && s.role !== "super_admin" && <button onClick={()=>setPendingAction({ kind:"reactivate", member:s })} disabled={busyId===s.id} style={{ padding:"6px 10px",borderRadius:8,border:0,background:"#F0FDF4",color:"#15803D",cursor:"pointer",display:"flex",gap:5 }}><RotateCcw size={12}/>Reactivate</button>}
                  {s.role !== "super_admin" && s.id !== state.user?.id && <button onClick={() => setPendingAction({ kind:"delete", member:s })} disabled={busyId === s.id} style={{ padding:"6px 12px",borderRadius:8,background:"#7F1D1D",color:"white",border:"none",fontSize:11,fontWeight:700,cursor:"pointer",display:"flex",alignItems:"center",gap:5 }}><Trash2 size={12}/>{s.status === "invited" ? "Cancel invitation" : "Delete account"}</button>}
                  {["active", "pending_approval"].includes(s.status) && s.role !== "super_admin" && s.id !== state.user?.id && (
                    <button onClick={() => setPendingAction({ kind:"deactivate", member:s })} disabled={busyId === s.id} style={{ padding:"6px 12px",borderRadius:8,background:"#FEF2F2",color:"#B42318",border:"none",fontSize:11,fontWeight:600,cursor:"pointer",display:"flex",alignItems:"center",gap:5 }}>
                      <Trash2 size={12}/>{busyId === s.id ? "Working…" : "Deactivate"}
                    </button>
                  )}
                </div>
              </div>
            </AdminCard>
          ))}
          {staff.length === 0 && <AdminCard><p style={{ fontSize:13,color:"#56657A",margin:0 }}>No staff accounts yet. Invite your team by work email.</p></AdminCard>}
        </div>
      )}
    </AdminLayout>
  );
}

// A9.9
export function AdminBulkEmailScreen({ onNavigate }: Props) {
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  return (
    <AdminLayout activeScreen="admin-bulk-email" onNavigate={onNavigate} title="Bulk Email">
      <AdminPageHeader title="Bulk Email" subtitle="Send email campaigns to customers"/>
      <div style={{ maxWidth:700 }}>
        <AdminCard>
          <div style={{ marginBottom:14 }}>
            <label style={{ fontSize:12,fontWeight:600,color:"#374151",display:"block",marginBottom:8 }}>Subject Line</label>
            <input value={subject} onChange={(e)=>setSubject(e.target.value)} placeholder="e.g. Important update from Kuula Microfinance" style={{ width:"100%",height:44,borderRadius:10,border:"1.5px solid #E5E7EB",padding:"0 14px",fontSize:14,color:"#374151",background:"#F9FAFB",outline:"none",boxSizing:"border-box" }}/>
          </div>
          <div style={{ marginBottom:14 }}>
            <label style={{ fontSize:12,fontWeight:600,color:"#374151",display:"block",marginBottom:8 }}>Email Body</label>
            <textarea value={body} onChange={(e)=>setBody(e.target.value)} rows={10} placeholder="Compose your email here. Use {{name}}, {{loan_id}}, {{amount}} for personalization..." style={{ width:"100%",borderRadius:10,border:"1.5px solid #E5E7EB",padding:"12px 14px",fontSize:13,outline:"none",boxSizing:"border-box",resize:"none" }}/>
          </div>
          <div style={{ display:"flex",gap:8,marginBottom:14,flexWrap:"wrap" }}>
            {["All Customers","Active Borrowers","Overdue Customers"].map((a)=>(
              <button key={a} style={{ padding:"6px 12px",borderRadius:20,border:"none",cursor:"pointer",fontSize:12,fontWeight:600,background:"#F3F4F6",color:"#56616F" }}>{a}</button>
            ))}
          </div>
          <div style={{ display:"flex",gap:10 }}>
            <button style={{ flex:1,height:46,borderRadius:10,background:"linear-gradient(135deg,#1768B5,#103B70)",color:"white",border:"none",fontSize:14,fontWeight:700,cursor:"pointer",display:"flex",alignItems:"center",justifyContent:"center",gap:8 }}>
              <Send size={16}/> Send Email Campaign
            </button>
            <button style={{ flex:1,height:46,borderRadius:10,background:"#F3F4F6",color:"#374151",border:"none",fontSize:14,fontWeight:700,cursor:"pointer" }}>Save Draft</button>
          </div>
        </AdminCard>
      </div>
    </AdminLayout>
  );
}
