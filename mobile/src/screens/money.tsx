import { ArrowDownLeft, ArrowUpRight, CircleCheck, CircleX, Clock3, FileDown, HandCoins, ReceiptText, Share2, Smartphone } from "lucide-react-native";
import { useEffect, useRef, useState } from "react";
import { View } from "react-native";
import { date, dateTime, tr, ugx } from "../i18n";
import { api, messageOf } from "../lib/api";
import { useLoad } from "../lib/load";
import { sharePdf } from "../lib/pdf";
import { useNav, useParams } from "../nav";
import { useKuula } from "../state";
import { C, type Tone } from "../theme";
import type { PaymentQuote, Txn } from "../types";
import { Banner, Badge, Button, Card, Chip, Chips, Empty, ErrorBox, Field, Loading, MoneyField, Row, Screen, Section, T, s } from "../ui";
import { isSettled } from "./loans";

const maskPhone = (phone: string) => (phone.length < 7 ? phone : `${phone.slice(0, 4)}••••${phone.slice(-3)}`);

export function Pay() {
  const nav = useNav();
  const { user } = useKuula();
  const { data, error, loading, refresh, refreshing } = useLoad(async () => {
    const r = await api.repayment();
    return { due: r ? Math.max(0, Number(r.total ?? 0) - Number(r.amountPaid ?? r.amount_paid ?? 0)) : 0, label: r?.collection?.label ?? "", pending: r?.collection?.stage === "processing", dueDate: r?.due_date };
  }, { fallback: "Could not load your repayment balance." });
  const [amount, setAmount] = useState<number | null>(null);
  const [quote, setQuote] = useState<PaymentQuote | null>(null);
  const [quoteError, setQuoteError] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState("");
  const paying = useRef(false);
  const due = data?.due ?? 0;
  const chosen = amount ?? due;
  const valid = Number.isSafeInteger(chosen) && chosen > 0 && chosen <= due;
  useEffect(() => {
    setQuote(null); setQuoteError("");
    if (!valid || data?.pending) return;
    let active = true;
    const timer = setTimeout(() => { api.quoteRepayment(chosen).then((q) => { if (active) setQuote(q); }, (e) => { if (active) setQuoteError(messageOf(e, "Could not verify payment fees")); }); }, 250);
    return () => { active = false; clearTimeout(timer); };
  }, [chosen, valid, data?.pending]);
  if (loading) return <Loading title="Loading your current balance…" />;
  if (!data) return <Screen onRefresh={refresh} refreshing={refreshing}><ErrorBox onRetry={refresh}>{error}</ErrorBox></Screen>;
  if (!due) return <Screen onRefresh={refresh} refreshing={refreshing}><Empty icon={CircleCheck} title="Nothing to pay" detail="You do not have an outstanding repayment."><Button title="View transactions" kind="secondary" onPress={() => nav.navigate("Tabs", { screen: "Activity" })} /></Empty></Screen>;
  const ready = quote?.loanCredit === chosen ? quote : null;
  const pay = async () => {
    if (!ready || paying.current) return;
    paying.current = true; setBusy(true); setFailed("");
    try {
      const r = await api.repay(chosen, ready);
      if (!r.isPending) throw new Error("Kuula did not start a Mobile Money collection. Your balance has not been changed.");
      nav.replace("Payment", { amount: r.amount ?? ready.totalDebit, loanCredit: ready.loanCredit, customerFee: ready.customerFee, reference: String(r.reference ?? r.uuid ?? ""), startedAt: new Date().toISOString() });
    } catch (e) { setFailed(messageOf(e, "Could not start the repayment collection. Check Transactions before trying again.")); refresh(); }
    finally { paying.current = false; setBusy(false); }
  };
  const quick = [...new Set([Math.round(due / 4), Math.round(due / 2), due])].filter((n) => n > 0).sort((a, b) => a - b);
  return <Screen onRefresh={refresh} refreshing={refreshing} footer={data.pending ? <Button title="View transactions" onPress={() => nav.navigate("Tabs", { screen: "Activity" })} /> : <>
    <ErrorBox>{failed || error}</ErrorBox>
    <Button title={busy ? "Starting Mobile Money prompt…" : ready ? (ready.customerFee > 0 ? "Pay {{amount}} including fee" : "Pay {{amount}}") : "Pay"} values={ready ? { amount: ugx(ready.totalDebit) } : undefined} busy={busy} disabled={!ready} onPress={() => { void pay(); }} />
  </>}>
    <Card style={{ backgroundColor: C.navy, borderColor: C.navy, padding: 20, gap: 4 }}><T k="small" color="#BBD0E5">Outstanding Balance</T><T k="money" raw color="#fff">{ugx(due)}</T><T k="small" color="#D5E4F3">{data.label}</T></Card>
    {data.pending ? <Banner tone="warn" title="A repayment is still being confirmed">Approve the Mobile Money prompt if it is still open. You can pay again after this payment is confirmed or cancelled.</Banner> : <>
      <Card>
        <MoneyField label="Repayment amount" value={chosen} onChange={setAmount} error={valid ? undefined : "Enter a whole amount no greater than the outstanding balance."} />
        <Chips>{quick.map((n) => <Chip key={n} title={n === due ? "Full · {{amount}}" : "{{amount}}"} values={{ amount: ugx(n) }} on={chosen === n} onPress={() => setAmount(n)} />)}</Chips>
      </Card>
      {valid && <Card style={{ gap: 0 }}><T k="strong" style={{ marginBottom: 4 }}>Payment breakdown</T>
        {ready ? <><Row label="Applied to loan" value={ugx(ready.loanCredit)} />{ready.customerFee > 0 && <Row label="Kuula payment fee (3%)" value={ugx(ready.customerFee)} />}<Row label="Total deducted from your phone" value={ugx(ready.totalDebit)} bold last /></>
          : <T k="small" color={quoteError ? C.danger : undefined}>{quoteError || "Calculating payment fees…"}</T>}</Card>}
      <Card style={{ flexDirection: "row", alignItems: "center" }}><View style={[s.icon, { backgroundColor: C.light }]}><Smartphone size={20} color={C.blue} /></View>
        <View style={s.fill}><T k="strong">Verified Mobile Money</T><T k="small" values={{ phone: maskPhone(user?.phone ?? "") }}>{"A prompt will be sent to {{phone}}. Approve it with your Mobile Money PIN. Never type that PIN in Kuula."}</T></View></Card>
      <T k="small">Starting a collection does not mark your repayment paid. Kuula updates your balance only after the payment provider confirms settlement.</T>
    </>}
  </Screen>;
}

export function Payment() {
  const nav = useNav();
  const p = useParams<"Payment">();
  const [waited, setWaited] = useState(false);
  const [state, setState] = useState<"pending" | "settled" | "failed">("pending");
  const [failed, setFailed] = useState("");
  useEffect(() => { const t = setTimeout(() => setWaited(true), 10 * 60_000); return () => clearTimeout(t); }, []);
  useLoad(async () => {
    const txn = (await api.transactions()).find((x) => !!p.reference && x.reference === p.reference);
    const status = txn?.status.toLowerCase() ?? "";
    setState(isSettled(status) ? "settled" : ["failed", "declined", "cancelled", "canceled"].includes(status) ? "failed" : "pending");
    return txn ?? null;
  }, { poll: state === "pending" && !waited ? 3000 : false });
  const look = {
    settled: { icon: CircleCheck, title: "Repayment Confirmed", detail: "Kuula has received provider confirmation and updated the financial transaction.", color: C.success, bg: C.successBg, status: "Provider-confirmed settlement" },
    failed: { icon: CircleX, title: "Repayment Not Completed", detail: "The collection did not settle. Your repayment balance is not reduced by this request.", color: C.danger, bg: C.dangerBg, status: "Not settled" },
    pending: { icon: Clock3, title: "Repayment Pending", detail: waited ? "Still confirming. Check Transactions later; do not pay again." : "Approve the Mobile Money prompt if it is still open. Kuula will mark the repayment settled only after provider confirmation.", color: C.warn, bg: C.warnBg, status: "Confirming with Mobile Money. Do not pay again." },
  }[state];
  const Icon = look.icon;
  const save = () => sharePdf({
    title: state === "settled" ? "Repayment Receipt" : "Repayment Request Record",
    meta: [["Reference", p.reference || "—"], ["Status", look.status], ["Amount", ugx(p.amount)], ["Applied to loan", ugx(p.loanCredit)], ["Kuula payment fee", ugx(p.customerFee)], ["Method", "Verified Mobile Money"], ["Requested", dateTime(p.startedAt)]],
    note: state === "settled" ? "This receipt reflects a repayment Kuula recorded only after payment-provider settlement confirmation." : "This record is not proof of repayment. Kuula reduces the outstanding balance only after payment-provider settlement confirmation.",
    filename: `kuula-repayment-${p.reference || "record"}.pdf`,
  }).catch((e) => setFailed(messageOf(e, "Could not make the PDF. Try again.")));
  return <Screen footer={<><ErrorBox>{failed}</ErrorBox>
    <Button title={state === "failed" ? "Try Again" : "View repayments"} onPress={() => (state === "failed" ? nav.replace("Pay") : nav.replace("LoanDetail"))} />
    <Button title={state === "settled" ? "Download Receipt" : "Download Request Record"} icon={FileDown} kind="secondary" onPress={() => { void save(); }} /></>}>
    <View accessibilityLiveRegion="polite" style={{ alignItems: "center", gap: 12, paddingVertical: 18 }}><View style={{ width: 92, height: 92, borderRadius: 46, backgroundColor: look.bg, alignItems: "center", justifyContent: "center" }}><Icon size={50} color={look.color} strokeWidth={1.7} /></View><T k="title" center>{look.title}</T><T center color={C.muted}>{look.detail}</T></View>
    <Card style={{ gap: 0, paddingVertical: 8 }}><Row label={state === "settled" ? "Amount Settled" : "Amount Requested"} value={ugx(p.amount)} bold /><Row label="Applied to loan" value={ugx(p.loanCredit)} />{p.customerFee > 0 && <Row label="Kuula payment fee (3%)" value={ugx(p.customerFee)} />}<Row label="Reference" value={p.reference || "—"} /><Row label="Requested" value={dateTime(p.startedAt)} /><Row label="Provider state" value={look.status} translate last /></Card>
  </Screen>;
}

const LABEL: Record<string, string> = { loan_disbursement: "Loan Disbursed", loan_disbursement_leg: "Loan Disbursed", loan_payment: "Loan Repayment", customer_refund: "Refund to you" };
const label = (t: Txn) => LABEL[t.type] ?? t.type.replace(/_/g, " ");
const incoming = (t: Txn) => t.type !== "loan_payment";
const state = (t: Txn): { title: string; tone: Tone } => (isSettled(t.status) ? { title: "Completed", tone: "success" } : ["failed", "declined", "cancelled", "canceled"].includes(t.status.toLowerCase()) ? { title: "Not completed", tone: "danger" } : { title: "Pending", tone: "warn" });

export function Activity() {
  const nav = useNav();
  const { user } = useKuula();
  const { data, error, loading, refresh, refreshing } = useLoad(api.transactions, { fallback: "Could not load transaction history." });
  const [filter, setFilter] = useState("All");
  const [search, setSearch] = useState("");
  const [failed, setFailed] = useState("");
  const list = (data ?? []).filter((t) => (filter === "All" || (filter === "Payments") === (t.type === "loan_payment")) && `${tr(label(t))} ${t.reference}`.toLowerCase().includes(search.trim().toLowerCase()));
  const statement = () => sharePdf({
    title: "Transaction Statement", meta: [["Customer", user?.fullName ?? ""], ["Phone", user?.phone ?? ""], ["Transactions", String(data?.length ?? 0)]],
    note: (data?.length ?? 0) >= 50 ? "This statement lists your 50 most recent transactions. Ask Kuula support for older records." : undefined,
    tables: [{ title: "Transactions", head: ["Date", "Type", "Amount", "Status", "Reference"], rows: (data ?? []).map((t) => [dateTime(t.createdAt), label(t), ugx(Math.abs(t.amount)), state(t).title, t.reference]) }],
    filename: `kuula-statement-${new Date().toISOString().slice(0, 10)}.pdf`,
  }).catch((e) => setFailed(messageOf(e, "Could not make the PDF. Try again.")));
  return <Screen onRefresh={refresh} refreshing={refreshing}>
    <ErrorBox onRetry={!failed && error ? refresh : undefined}>{failed || error}</ErrorBox>
    {loading && <Loading title="Loading transactions…" />}
    {!!data?.length && <><Button title="Save or share statement (PDF)" icon={Share2} kind="secondary" onPress={() => { void statement(); }} />
      <Field label="Search" value={search} onChange={setSearch} placeholder="Type or reference" autoCapitalize="none" />
      <Chips>{["All", "Loans", "Payments"].map((f) => <Chip key={f} title={f} on={filter === f} onPress={() => setFilter(f)} />)}</Chips></>}
    {list.map((t) => { const st = state(t); return <Card key={t.id} onPress={() => nav.navigate("Transaction", { id: t.id })} style={{ flexDirection: "row", alignItems: "center" }}>
      <View style={[s.icon, { backgroundColor: incoming(t) ? C.successBg : C.pale }]}>{incoming(t) ? <ArrowDownLeft size={20} color={C.success} /> : <ArrowUpRight size={20} color={C.blue} />}</View>
      <View style={s.fill}><T k="strong">{label(t)}</T><T k="small" raw>{date(t.createdAt)}</T></View>
      <View style={{ alignItems: "flex-end", gap: 4 }}><T k="strong" raw>{ugx(Math.abs(t.amount))}</T><Badge title={st.title} tone={st.tone} /></View>
    </Card>; })}
    {data && !list.length && <Empty icon={ReceiptText} title={data.length ? "No matching transactions" : "No transactions yet"} detail={data.length ? "Try a different search or filter." : "Your settled and pending loan transactions will appear here."}>{!data.length && <Button title="Apply for a loan" icon={HandCoins} kind="secondary" onPress={() => nav.navigate("Apply")} />}</Empty>}
  </Screen>;
}

export function Transaction() {
  const { id } = useParams<"Transaction">();
  const { data, error, loading, refresh, refreshing } = useLoad(async () => (await api.transactions()).find((t) => t.id === id) ?? null);
  const [failed, setFailed] = useState("");
  if (loading) return <Loading title="Loading transaction…" />;
  if (!data) return <Screen onRefresh={refresh} refreshing={refreshing}><ErrorBox onRetry={refresh}>{error}</ErrorBox>{!error && <Empty icon={ReceiptText} title="Transaction not found" />}</Screen>;
  const st = state(data);
  const fee = data.type === "loan_payment" ? data.customerFee ?? 0 : 0;
  const receipt = () => sharePdf({
    title: st.tone === "success" ? "Transaction Receipt" : "Transaction Record",
    meta: [["Type", label(data)], ["Status", st.title], ["Amount", ugx(Math.abs(data.amount))], ...(fee ? [["Applied to loan", ugx(Math.abs(data.amount) - fee)], ["Kuula payment fee", ugx(fee)]] as Array<[string, string]> : []), ["Date", dateTime(data.createdAt)], ["Reference", data.reference || "—"], ["Transaction ID", data.id]],
    note: st.tone === "success" ? undefined : "This record is not proof of payment.", filename: `kuula-transaction-${data.reference || data.id}.pdf`,
  }).catch((e) => setFailed(messageOf(e, "Could not make the PDF. Try again.")));
  return <Screen onRefresh={refresh} refreshing={refreshing} footer={<><ErrorBox>{failed}</ErrorBox><Button title="Save or share receipt (PDF)" icon={Share2} onPress={() => { void receipt(); }} /></>}>
    <View style={{ alignItems: "center", gap: 8, paddingVertical: 14 }}><View><Badge title={st.title} tone={st.tone} /></View><T k="money" raw>{ugx(Math.abs(data.amount))}</T><T color={C.muted}>{label(data)}</T></View>
    <Section title="Transaction Information"><Card style={{ gap: 0, paddingVertical: 6 }}>
      {fee > 0 && <><Row label="Applied to loan" value={ugx(Math.abs(data.amount) - fee)} /><Row label="Kuula payment fee (3%)" value={ugx(fee)} /></>}
      <Row label="Date" value={dateTime(data.createdAt)} /><Row label="Reference" value={data.reference || "—"} /><Row label="Transaction ID" value={data.id} last /></Card></Section>
  </Screen>;
}
