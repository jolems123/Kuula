import { Check, Circle, Clock3, FileText, HandCoins } from "lucide-react-native";
import { useState } from "react";
import { View } from "react-native";
import { PRICING, localQuote } from "../../../src/app/lib/pricing";
import { MAX_AMOUNT, MIN_AMOUNT, TERM_OPTIONS } from "../config";
import { date, dateTime, tr, ugx } from "../i18n";
import { api, messageOf } from "../lib/api";
import { useLoad } from "../lib/load";
import { useNav, useParams } from "../nav";
import { useKuula } from "../state";
import { C, type Tone } from "../theme";
import type { Disbursement, Loan } from "../types";
import { Badge, Banner, Button, Card, Checkbox, Chip, Chips, Empty, ErrorBox, Field, Loading, MoneyField, Progress, Row, Screen, Section, T, s } from "../ui";

export const STATUS: Record<string, { label: string; tone: Tone }> = {
  pending: { label: "Under review", tone: "warn" }, resubmitted: { label: "Resubmitted", tone: "warn" }, offered: { label: "Offer available", tone: "info" },
  disbursing: { label: "Settlement pending", tone: "info" }, approved: { label: "Approved", tone: "success" }, active: { label: "Active", tone: "success" },
  overdue: { label: "Overdue", tone: "danger" }, paid: { label: "Paid", tone: "success" }, rejected: { label: "Not approved", tone: "danger" }, failed: { label: "Failed", tone: "danger" },
  expired: { label: "Offer expired", tone: "neutral" }, cancelled: { label: "Payout cancelled", tone: "neutral" },
};
const statusOf = (loan: Loan) => STATUS[loan.status] ?? { label: loan.status.replace(/_/g, " "), tone: "neutral" as Tone };
const FUNDED = ["active", "overdue", "paid"];
const FILTERS: Array<{ id: string; label: string; match: (status: string) => boolean }> = [
  { id: "all", label: "All", match: () => true }, { id: "open", label: "Open / Active", match: (x) => ["pending", "resubmitted", "offered", "approved", "disbursing", "active", "overdue"].includes(x) },
  { id: "paid", label: "Paid", match: (x) => x === "paid" }, { id: "closed", label: "Not approved", match: (x) => ["rejected", "failed", "expired", "cancelled"].includes(x) },
];

export function Borrow() {
  const nav = useNav();
  const [filter, setFilter] = useState("all");
  const { data: loans, error, loading, refresh, refreshing } = useLoad(api.loans, { fallback: "Could not load credit history." });
  const open = (loan: Loan) => {
    if (loan.status === "offered" || loan.status === "approved" || loan.status === "disbursing") nav.navigate("Agreement", { loanId: loan.id });
    else if (FUNDED.includes(loan.status)) nav.navigate("LoanDetail", { loanId: loan.id });
    else nav.navigate("LoanStatus", { loanId: loan.id });
  };
  const list = (loans ?? []).filter((loan) => FILTERS.find((f) => f.id === filter)!.match(loan.status));
  return <Screen onRefresh={refresh} refreshing={refreshing}>
    <View style={{ flexDirection: "row", gap: 10 }}>
      <Button title="Apply for a loan" icon={HandCoins} onPress={() => nav.navigate("Apply")} style={{ flex: 1.3, paddingHorizontal: 10 }} /><Button title="Calculator" kind="secondary" onPress={() => nav.navigate("Calculator")} style={{ flex: 1, paddingHorizontal: 10 }} />
    </View>
    <ErrorBox onRetry={refresh}>{error}</ErrorBox>
    {loading && <Loading title="Loading your credit history…" />}
    {loans && loans.length > 0 && <Chips>{FILTERS.map((f) => <Chip key={f.id} title={f.label} on={filter === f.id} onPress={() => setFilter(f.id)} />)}</Chips>}
    {list.map((loan) => { const st = statusOf(loan); return <Card key={loan.id} onPress={() => open(loan)}>
      <View style={s.between}><T k="money" raw style={{ fontSize: 23, lineHeight: 29 }}>{ugx(loan.amount)}</T><Badge title={st.label} tone={st.tone} /></View>
      <T k="small">{loan.purpose}</T>
      <View style={s.between}><T k="small" raw>{`${tr("{{count}} days", { count: loan.termDays })} · ${tr("Applied")} ${date(loan.createdAt)}`}</T></View>
      <T k="strong" color={C.blue}>{loan.status === "offered" ? "Review offer" : loan.status === "disbursing" || loan.status === "approved" ? "View payout progress" : FUNDED.includes(loan.status) ? "View repayments" : "Track application"}</T>
      {FUNDED.includes(loan.status) ? null : loan.status !== "pending" && loan.status !== "resubmitted" ? null : <T k="small" raw>{loan.agreementNumber ?? tr("Pending reference")}</T>}
    </Card>; })}
    {loans && !list.length && <Empty icon={FileText} title={loans.length ? "No records in this category" : "No loans yet"} detail={loans.length ? undefined : "When you apply, you can follow every step here."} />}
  </Screen>;
}

/** The seven steps from application to final repayment, with the ones Kuula has confirmed ticked. */
function stages(loan: Loan, payout: Disbursement | null) {
  const funded = FUNDED.includes(loan.status);
  const decided = funded || ["offered", "approved", "disbursing", "rejected"].includes(loan.status);
  const release = payout?.status === "awaiting_release";
  const attention = ["attention_required", "failed", "cancelled"].includes(payout?.status ?? "");
  const closed = ["rejected", "failed", "cancelled", "expired"].includes(loan.status);
  return [
    { label: "Application submitted", done: true, detail: "Application received" },
    { label: "Application review", done: decided, detail: decided ? "Business and credit checks completed" : closed ? "Closed" : "Business and credit checks in progress" },
    { label: "Loan decision", done: decided, detail: closed ? "Review the decision details" : decided ? "Decision recorded" : "Awaiting Kuula's decision" },
    { label: "Review & sign agreement", done: !!loan.agreementAccepted, detail: loan.agreementAccepted ? "Electronic acceptance recorded" : loan.status === "offered" ? "Your signature is needed" : "Available after an offer" },
    { label: "Payment authorization & processing", done: funded, now: loan.status === "disbursing", detail: funded ? "Payment processing completed" : release ? "Awaiting independent Finance authorization" : attention ? "Kuula review required" : loan.status === "disbursing" ? "Payment is being processed" : "Starts after agreement signing" },
    { label: "Funds received", done: funded, detail: funded ? "Confirmed by the payment provider" : "Not confirmed as received" },
    { label: "Repayment & completion", done: loan.status === "paid", detail: loan.status === "paid" ? "Facility fully repaid" : funded ? "Manage repayments and due dates" : "Begins after confirmed settlement" },
  ];
}

export function LoanStatus() {
  const nav = useNav();
  const { loanId } = useParams<"LoanStatus">();
  const { data, error, loading, refresh, refreshing } = useLoad(async () => {
    const loan = (await api.loans()).find((x) => x.id === loanId) ?? null;
    return { loan, payout: loan?.status === "disbursing" ? await api.disbursement(loanId).catch(() => null) : null };
  }, { poll: 10_000, fallback: "Unable to refresh application status. The last confirmed information is shown; please retry once connected." });
  if (loading) return <Loading title="Checking status…" />;
  const loan = data?.loan;
  if (!loan) return <Screen><ErrorBox onRetry={refresh}>{error}</ErrorBox><Empty icon={FileText} title="Application not found" detail="Open My loans to see your applications."><Button title="My loans" onPress={() => nav.navigate("Tabs", { screen: "Borrow" })} /></Empty></Screen>;
  const st = statusOf(loan);
  const review = ["pending", "resubmitted"].includes(loan.status);
  const closed = ["rejected", "failed", "expired", "cancelled"].includes(loan.status);
  const steps = stages(loan, data.payout);
  const action = ["offered", "approved", "disbursing"].includes(loan.status) ? { title: loan.status === "offered" ? "Review & sign agreement" : "View payment status", go: () => nav.navigate("Agreement", { loanId }) }
    : FUNDED.includes(loan.status) ? { title: "View repayments", go: () => nav.navigate("LoanDetail", { loanId }) } : null;
  return <Screen onRefresh={refresh} refreshing={refreshing} footer={action ? <Button title={action.title} onPress={action.go} /> : undefined}>
    <ErrorBox onRetry={refresh}>{error}</ErrorBox>
    <Card style={{ gap: 8 }}><Badge title={st.label} tone={st.tone} /><T k="money" raw>{ugx(loan.amount)}</T><T k="small">{loan.purpose}</T></Card>
    {review && <Banner title="Application Under Review">Kuula is reviewing your identity, affordability and supporting information. We will update you here when the review changes.</Banner>}
    {closed && <Banner tone="danger" title={loan.status === "expired" ? "Offer expired" : loan.status === "cancelled" ? "Payout cancelled" : "Application Not Approved"}>For questions about this application, message the Kuula team below or contact support. Any future application will be reviewed by a loan officer.</Banner>}
    <Section title="Application progress"><Card style={{ gap: 0 }}>{steps.map((step, i) => <View key={step.label} style={{ flexDirection: "row", gap: 12, minHeight: 58 }}>
      <View style={{ alignItems: "center" }}>
        <View style={{ width: 28, height: 28, borderRadius: 14, alignItems: "center", justifyContent: "center", backgroundColor: step.done ? C.success : step.now ? C.warnBg : C.bg }}>{step.done ? <Check size={17} color="#fff" strokeWidth={3} /> : step.now ? <Clock3 size={17} color={C.warn} /> : <Circle size={14} color="#8FA1B3" />}</View>
        {i < steps.length - 1 && <View style={{ flex: 1, width: 2, backgroundColor: step.done ? C.success : C.line, marginVertical: 3 }} />}
      </View>
      <View style={{ flex: 1, paddingBottom: 14 }}><T k="label">{step.label}</T><T k="small">{step.detail}</T></View>
    </View>)}</Card></Section>
    {review && <Guarantor loanId={loanId} />}
    <Section title="Application details"><Card style={{ gap: 0, paddingVertical: 6 }}>
      <Row label="Agreement reference" value={loan.agreementNumber ?? tr("Pending reference")} />
      <Row label="Term" value={tr("{{count}} days", { count: loan.termDays })} />
      <Row label="Payment network" value={loan.channel} />
      <Row label="Applied On" value={dateTime(loan.createdAt)} />
      <Row last label="Decision Time" value={review ? tr("In progress...") : dateTime(loan.decidedAt)} />
    </Card></Section>
    <Messages loanId={loanId} />
  </Screen>;
}

function Guarantor({ loanId }: { loanId: string }) {
  const { data: status } = useLoad(() => api.guarantorRequirement(loanId).catch(() => "unavailable"));
  const [form, setForm] = useState({ fullName: "", phone: "", relationship: "" });
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  if (!status || ["not_required", "waived", "unavailable"].includes(status)) return null;
  if (status === "verified") return <Banner tone="success">Guarantor requirement reviewed.</Banner>;
  const send = async () => {
    if (!form.fullName.trim() || !form.phone.trim() || !form.relationship.trim()) return setError("Enter the person's name, phone number and relationship to you.");
    setBusy(true); setError("");
    try { const r = await api.nominateGuarantor(loanId, { ...form, permissionToContact: true }); setDone(r.deliveryAccepted ? "Invitation sent for review. No guarantee exists until independent verification and signing." : "Nomination saved, but SMS invitation delivery is not confirmed."); }
    catch (e) { setError(messageOf(e, "Unable to nominate guarantor")); } finally { setBusy(false); }
  };
  return <Section title="Guarantor requested by Kuula" detail="Nominate someone who has agreed to receive an invitation. Their participation is voluntary and does not create a debt obligation.">
    {done ? <Banner tone="success">{done}</Banner> : <Card>
      <Field label="Full name" value={form.fullName} onChange={(fullName) => setForm({ ...form, fullName })} maxLength={120} autoCapitalize="words" />
      <Field label="Phone number" value={form.phone} onChange={(phone) => setForm({ ...form, phone })} keyboard="phone-pad" maxLength={16} placeholder="07XXXXXXXX" rawPlaceholder />
      <Field label="Relationship" value={form.relationship} onChange={(relationship) => setForm({ ...form, relationship })} maxLength={80} />
      <Checkbox checked={agreed} onChange={setAgreed}>I have this person's permission to share their contact information for an invitation.</Checkbox>
      <ErrorBox>{error}</ErrorBox>
      <Button title={busy ? "Sending…" : "Invite guarantor"} busy={busy} disabled={!agreed} onPress={() => { void send(); }} />
    </Card>}
  </Section>;
}

/** Questions between the customer and the officer handling this application. */
function Messages({ loanId }: { loanId: string }) {
  const { user } = useKuula();
  const { data, error, reload } = useLoad(() => api.loanMessages(loanId), { poll: 15_000 });
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState("");
  const send = async () => {
    setBusy(true); setFailed("");
    try { await api.postLoanMessage(loanId, text.trim()); setText(""); await reload(); } catch (e) { setFailed(messageOf(e, "Your message was not sent. Please try again.")); } finally { setBusy(false); }
  };
  return <Section title="Messages about this application" detail="Never send your PIN, SMS codes or Mobile Money PIN.">
    <Card>
      {data?.map((m) => { const mine = m.sender_id === user?.id; return <View key={m.id} style={{ alignSelf: mine ? "flex-end" : "flex-start", maxWidth: "88%", backgroundColor: mine ? C.light : C.bg, borderRadius: 14, padding: 12, gap: 3 }}>
        <T k="small" color={C.navy}>{mine ? "You" : "Kuula"}</T><T raw>{m.content}</T><T k="small" raw>{dateTime(m.created_at)}</T></View>; })}
      {data && !data.length && <T k="small">No messages yet.</T>}
      <Field label="Write a message" value={text} onChange={setText} multiline maxLength={2000} autoCapitalize="sentences" />
      <ErrorBox>{failed || error}</ErrorBox>
      <Button title={busy ? "Sending…" : "Send message"} kind="secondary" busy={busy} disabled={!text.trim()} onPress={() => { void send(); }} />
    </Card>
  </Section>;
}

const SETTLED = ["completed", "settled", "paid", "success", "successful"];
export const isSettled = (status: string) => SETTLED.includes(status.toLowerCase());
export function LoanDetail() {
  const nav = useNav();
  const loanId = useParams<"LoanDetail">()?.loanId;
  const { data, error, loading, refresh, refreshing } = useLoad(async () => {
    const [loans, repayment, txns] = await Promise.all([api.loans(), api.repayment(), api.transactions()]);
    const funded = loans.filter((x) => ["active", "overdue", "disbursing", "paid"].includes(x.status));
    const loan = loanId ? loans.find((x) => x.id === loanId) : funded.find((x) => x.status !== "paid") ?? funded[0];
    if (!loan) return { loan: null };
    const mine = (id?: string) => !!id && (id === loan.loanId || id === loan.id);
    const open = repayment && mine(repayment.loanId) ? repayment : null;
    // The server only returns an open repayment, so a finished loan is shown as fully paid.
    const total = open ? Number(open.total ?? 0) : loan.status === "paid" ? loan.total : null;
    const paid = open ? Number(open.amountPaid ?? open.amount_paid ?? 0) : total ?? 0;
    return { loan, open, total, paid, payments: txns.filter((x) => x.type === "loan_payment" && mine(x.loanId)) };
  }, { fallback: "Could not load your credit details." });
  if (loading) return <Loading title="Loading current credit details…" />;
  if (!data?.loan) return <Screen><ErrorBox onRetry={refresh}>{error}</ErrorBox>{!error && <Empty icon={HandCoins} title="No active loan" detail="No active or recently completed credit facility was found."><Button title="Apply for a loan" onPress={() => nav.navigate("Apply")} /></Empty>}</Screen>;
  const { loan, open, total, paid, payments } = data as { loan: Loan; open: Awaited<ReturnType<typeof api.repayment>>; total: number | null; paid: number; payments: Awaited<ReturnType<typeof api.transactions>> };
  const left = total == null ? null : Math.max(0, total - paid);
  const percent = total ? Math.round((paid / total) * 100) : 0;
  const overdue = loan.status === "overdue" || (loan.status === "active" && !!left && (open?.collection?.daysToDue ?? 0) < 0);
  const st = overdue ? STATUS.overdue : statusOf(loan);
  const canPay = !!left && ["active", "overdue"].includes(loan.status);
  return <Screen onRefresh={refresh} refreshing={refreshing} footer={<>{canPay && <Button title="Make Repayment" onPress={() => nav.navigate("Pay")} />}<Button title="View Agreement" kind="secondary" onPress={() => nav.navigate("Agreement", { loanId: loan.id })} /></>}>
    <ErrorBox onRetry={refresh}>{error}</ErrorBox>
    <Card style={{ backgroundColor: C.navy, borderColor: C.navy, padding: 20 }}>
      <Badge title={st.label} tone={st.tone} />
      <View><T k="small" color="#BBD0E5">{left == null ? "Approved Principal" : "Outstanding"}</T><T k="money" color="#fff" raw>{ugx(left ?? loan.amount)}</T></View>
      {total != null && <><Progress percent={percent} /><View style={s.between}><T k="small" color="#D5E4F3" raw>{`${tr("Paid")} ${ugx(paid)}`}</T><T k="small" color="#D5E4F3" raw>{`${percent}%`}</T></View></>}
      {open?.collection?.label ? <T k="small" color="#fff">{open.collection.label}</T> : null}
    </Card>
    {open?.collection?.stage === "processing" && <Banner tone="warn">Mobile-money payment pending</Banner>}
    <Card style={{ gap: 0, paddingVertical: 6 }}>
      <Row label="Approved Principal" value={ugx(loan.amount)} /><Row label="Total repayment" value={loan.total ? ugx(loan.total) : "—"} /><Row label="Term" value={tr("{{count}} days", { count: loan.termDays })} />
      <Row label="Due date" value={date(open?.due_date ?? loan.dueDate)} bold /><Row label="Purpose" value={loan.purpose} translate /><Row label="Agreement reference" value={loan.agreementNumber ?? "—"} last />
    </Card>
    <Section title="Repayment Transactions"><Card style={{ gap: 0, paddingVertical: 6 }}>
      {payments.length === 0 ? <T k="small" style={{ paddingVertical: 12 }}>No repayment transactions yet.</T> : payments.map((p, i) => <Row key={p.id} label={date(p.createdAt)} value={`${ugx(Math.max(0, Math.abs(p.amount) - (p.customerFee ?? 0)))}\n${tr(isSettled(p.status) ? "Provider confirmed" : p.status === "pending" ? "Awaiting provider" : "Not settled")}`} last={i === payments.length - 1} />)}
    </Card></Section>
  </Screen>;
}

export function Calculator() {
  const nav = useNav();
  const [amount, setAmount] = useState(500_000);
  const [term, setTerm] = useState(90);
  const valid = amount >= MIN_AMOUNT && amount <= MAX_AMOUNT;
  const quote = valid ? localQuote(amount, term) : null;
  return <Screen footer={<Button title="Apply with these figures" disabled={!valid} onPress={() => nav.navigate("Apply", { amount, termDays: term, purpose: "" })} />}>
    <Card><MoneyField label="How much do you need?" value={amount} onChange={setAmount} hint="From UGX 50,000 to UGX 2,000,000" error={valid ? undefined : "Enter a whole loan amount between UGX 50,000 and UGX 2,000,000."} />
      <T k="label">How long do you need to repay?</T><Chips>{TERM_OPTIONS.map((n) => <Chip key={n} title="{{count}} days" values={{ count: n }} on={term === n} onPress={() => setTerm(n)} />)}</Chips></Card>
    {quote && <Card style={{ gap: 0 }}><T k="small">Estimated loan plus interest</T><T k="money" raw>{ugx(quote.principal + quote.interest)}</T>
      <Row label="You borrow" value={ugx(quote.principal)} /><Row label="Interest" value={ugx(quote.interest)} /><Row label="Yearly interest rate" value={`${(PRICING.MAX_APR * 100).toFixed(1)}%`} last /></Card>}
    <Banner title="This is an estimate">It uses Kuula's highest interest rate and simple interest. Kuula pays the Mobile Money charges. Your loan offer shows the exact interest, every fee, the amount you receive and the total to repay before you accept anything.</Banner>
  </Screen>;
}
