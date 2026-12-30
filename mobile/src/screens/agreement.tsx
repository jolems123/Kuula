import { FileText, Share2 } from "lucide-react-native";
import { useRef, useState } from "react";
import { Platform, View, type ScrollViewInstance } from "react-native";
import { APP_VERSION } from "../config";
import { dateTime, tr, ugx } from "../i18n";
import { AGREEMENT_VERSION, agreementClauses, payeeOf } from "../lib/agreement";
import { api, messageOf } from "../lib/api";
import { useLoad } from "../lib/load";
import { sharePdf } from "../lib/pdf";
import { useNav, useParams } from "../nav";
import { useKuula } from "../state";
import { C } from "../theme";
import type { Disbursement } from "../types";
import { Badge, Banner, Button, Card, Checkbox, Empty, ErrorBox, Field, Loading, Progress, Row, Screen, Section, T, s } from "../ui";

const plain = (name: string) => name.trim().replace(/\s+/g, " ").toLowerCase();
const FINISHED = ["settled", "failed", "attention_required", "cancelled"];

export function Agreement() {
  const nav = useNav();
  const { loanId } = useParams<"Agreement">();
  const { user } = useKuula();
  const [name, setName] = useState("");
  const [understood, setUnderstood] = useState(false);
  const [busy, setBusy] = useState<"sign" | "payout" | "pdf" | null>(null);
  const working = useRef(false);
  const scroll = useRef<ScrollViewInstance>(null);
  const [failed, setFailed] = useState("");
  const [moving, setMoving] = useState(false);
  const { data, error, loading, reload, refresh, refreshing } = useLoad(async () => {
    const loan = (await api.loans()).find((x) => x.id === loanId);
    if (!loan || !["offered", "approved", "disbursing", "active", "overdue", "paid"].includes(loan.status)) return { loan: null } as const;
    // Every price must be confirmed by the server before the customer can sign.
    const [charges, fees, receipt, payout] = await Promise.all([api.offerCharges(loanId), api.paymentFees(loanId), api.agreementReceipt(loanId), loan.status === "offered" ? null : api.disbursement(loanId)]);
    setMoving(!!payout && !FINISHED.includes(payout.status));
    return { loan, charges, fees, receipt, payout } as const;
  }, { poll: moving ? 10_000 : false, fallback: "Could not load your credit offer." });
  if (loading) return <Loading title="Loading your offer…" />;
  if (!data) return <Screen onRefresh={refresh} refreshing={refreshing}><ErrorBox>{error}</ErrorBox><Button title="Try again" onPress={() => { void reload(); }} /></Screen>;
  if (!data.loan) return <Screen><Empty icon={FileText} title="No approved offer to review" detail="When an offer is ready, it will appear under My loans."><Button title="My loans" onPress={() => nav.navigate("Tabs", { screen: "Borrow" })} /></Empty></Screen>;
  const { loan, charges, fees, receipt, payout } = data;
  const borrower = user?.fullName ?? "";
  const partner = !!loan.partnerFinancingRequestId;
  const clauses = agreementClauses(loan, borrower, { ready: true, charges, fees });
  const signed = receipt.signed || !!receipt.accepted || !!loan.agreementAccepted;
  const matches = plain(name) === plain(borrower) && !!borrower;
  const collection = fees ? Math.ceil(((loan.total ?? 0) * fees.collectionBps) / 10_000) : 0;
  const act = async (kind: "sign" | "payout" | "pdf", work: () => Promise<unknown>, fallback: string) => {
    if (working.current) return;
    working.current = true; setBusy(kind); setFailed("");
    try { await work(); } catch (e) { setFailed(messageOf(e, fallback)); } finally { working.current = false; setBusy(null); }
  };
  const sign = () => act("sign", async () => {
    await api.acceptAgreement(loanId, {
      paymentFeePolicy: fees?.policyVersion ?? null, netDisbursement: fees?.netDisbursement ?? loan.amount, payoutFee: fees?.payoutFee ?? 0, appVersion: APP_VERSION,
      signatureVersion: "typed_name_v1", signedByName: name.trim().replace(/\s+/g, " "), explicitConsent: understood, platform: `Kuula ${Platform.OS} ${String(Platform.Version)}`.slice(0, 255),
      disbursementMode: partner ? "direct_payee" : "customer_mobile_money", partnerFinancingRequestId: loan.partnerFinancingRequestId ?? null,
    });
    await reload();
  }, "Could not record your agreement acceptance.");
  const payoutNow = () => act("payout", async () => { await api.requestPayout(loan); await reload(); scroll.current?.scrollTo({ y: 0 }); }, "Could not start settlement.");
  const pdf = () => act("pdf", () => sharePdf({
    title: partner ? "Restricted-Purpose Credit Agreement" : "Loan Agreement", subtitle: `Agreement No: ${loan.agreementNumber ?? "—"}`,
    meta: [
      ["Lender", "Kuula Microfinance Limited"], ["Borrower", borrower], ["National ID", user?.nationalId ?? "—"], ["Principal", ugx(loan.amount)], ["Total Repayment", ugx(loan.total ?? 0)],
      ...(partner ? [["Verified Payee", payeeOf(loan)], ["Invoice / Order", loan.invoiceReference || "Recorded in application"]] as Array<[string, string]> : []),
      ["Status", receipt.signed ? "ELECTRONICALLY SIGNED" : signed ? "Acceptance recorded; verified signature evidence unavailable" : "DRAFT — NOT SIGNED"], ["Terms version", receipt.agreementVersion ?? AGREEMENT_VERSION],
    ],
    tables: [
      { title: "Terms", head: ["Clause", "Detail"], rows: clauses.map((c) => [c.title, c.body]) },
      { title: "Agreement execution", head: ["Field", "Recorded evidence"], rows: receipt.signed
        ? [["Status", "ELECTRONICALLY SIGNED"], ["Signed by (borrower)", receipt.signedByName ?? "—"], ["Signature method", receipt.signatureMethod ?? "Typed-name electronic signature"], ["Recorded acceptance (UTC)", receipt.acceptedAt ? new Date(receipt.acceptedAt).toISOString() : "—"], ["Agreement reference", loan.agreementNumber ?? "—"]]
        : [["Status", signed ? "Acceptance recorded; verified signature evidence unavailable" : "UNSIGNED DRAFT"], ["Electronic signature", "Not verified — this document is not proof of a signed agreement"]] },
    ],
    filename: `kuula-credit-agreement-${loan.agreementNumber ?? loan.id}.pdf`,
  }), "Could not make the PDF. Try again.");
  const canRequest = signed && !payout && ["offered", "approved"].includes(loan.status);
  const expired = !signed && !!loan.offerExpiresAt && new Date(loan.offerExpiresAt).getTime() < Date.now();
  return <Screen scrollRef={scroll} onRefresh={refresh} refreshing={refreshing} footer={<>
    <ErrorBox>{failed}</ErrorBox>
    {!signed ? <><Button title={busy === "sign" ? "Recording acceptance…" : "Accept Credit Agreement"} busy={busy === "sign"} disabled={!understood || !matches || expired || !!busy || !!error} onPress={() => { void sign(); }} />
      <T k="small" center>{expired ? "This offer has expired. Contact Kuula support." : !matches ? "Type your registered name exactly as shown to sign." : !understood ? "Read the agreement and tick the consent box to accept." : "Accepting records your signature. You will then confirm the payout request as a separate step."}</T></>
      : canRequest ? <><Button title={busy === "payout" ? "Starting secure settlement…" : "Continue: Request Disbursement"} busy={busy === "payout"} disabled={!!busy} onPress={() => { void payoutNow(); }} /><T k="small" center>Agreement accepted. A Kuula staff member must authorize payment separately.</T></>
      : ["active", "overdue", "paid"].includes(loan.status) ? <Button title="View repayments" onPress={() => nav.navigate("LoanDetail", { loanId })} /> : <Button title="Go to home" kind="secondary" onPress={() => nav.navigate("Tabs", { screen: "Home" })} />}
  </>}>
    {error ? <Banner tone="warn">{error}</Banner> : null}
    {payout && <Payout payout={payout} to={partner ? payeeOf(loan) : tr("your Mobile Money")} />}
    <Card style={{ gap: 4 }}>
      <View style={s.between}><Badge title={receipt.signed ? "Signed" : signed ? "Accepted" : "Your signature is needed"} tone={signed ? "success" : "warn"} /><T k="small" raw>{loan.agreementNumber ?? ""}</T></View>
      <T k="small" style={{ marginTop: 8 }}>You will receive</T><T k="money" raw color={C.navy}>{ugx(fees?.netDisbursement ?? loan.amount)}</T>
      <Row label="Approved principal" value={ugx(loan.amount)} />
      {fees ? <Row label="Kuula payout fee (3%), taken from the principal" value={`− ${ugx(fees.payoutFee)}`} /> : null}
      <Row label="Interest" value={ugx(loan.interest ?? Math.max(0, (loan.total ?? 0) - loan.amount))} />
      <Row label="Annual interest rate" value={loan.apr != null ? `${Number((loan.apr * 100).toFixed(1))}%` : "—"} />
      {charges.length ? charges.map((c, i) => <Row key={i} label={c.label} value={ugx(c.amount)} />) : <Row label="Additional approved charges" value={ugx(0)} />}
      <Row label="Total repayment" value={ugx(loan.total ?? 0)} bold />
      {fees ? <Row label="Payment fee (3%) if repaid at once" value={`+ ${ugx(collection)}`} /> : null}
      {fees ? <Row label="Total you would pay from your phone" value={ugx((loan.total ?? 0) + collection)} bold /> : null}
      <Row label="Term" value={tr("{{count}} days", { count: loan.termDays })} last={signed || !loan.offerExpiresAt} />
      {!signed && loan.offerExpiresAt ? <Row label="Offer expires" value={dateTime(loan.offerExpiresAt)} last /> : null}
    </Card>
    {partner && <Banner title="Direct to verified payee" raw>{payeeOf(loan)}</Banner>}
    <Button title="Save or share the agreement (PDF)" icon={Share2} kind="secondary" busy={busy === "pdf"} disabled={!!busy} onPress={() => { void pdf(); }} />
    <Section title="Agreement terms and borrower protections"><Card style={{ gap: 16 }}>{clauses.map((c) => <View key={c.title} style={{ gap: 4 }}><T k="strong" raw>{c.title}</T><T raw style={{ fontSize: 14.5, lineHeight: 22 }}>{c.body}</T></View>)}</Card></Section>
    {signed ? <Banner tone="success" title="Agreement acceptance securely recorded" raw>{`${receipt.signedByName ?? borrower} · ${dateTime(receipt.acceptedAt ?? loan.agreementAcceptedAt)}`}</Banner>
      : <Section title="Sign your exact loan offer" detail="Your typed name and consent will be attached to the server-recorded agreement. Signing does not disburse money; an independent Kuula staff release is still required."><Card>
        <T k="small" values={{ name: borrower }}>{"Registered name: {{name}}"}</T>
        <Field label="Type your full name to sign" value={name} onChange={setName} autoCapitalize="words" autoComplete="off" maxLength={120} error={name && !matches && name.trim().length >= borrower.length ? "The signature must match the registered name shown above." : undefined} />
        <Checkbox checked={understood} onChange={setUnderstood}>I have reviewed the principal, interest, repayment period, payment fees, repayment obligations, and default/dispute information. I voluntarily accept this offer and sign electronically.</Checkbox>
      </Card></Section>}
  </Screen>;
}

function Payout({ payout, to }: { payout: Disbursement; to: string }) {
  const target = payout.netDisbursement ?? payout.approvedAmount;
  const settled = payout.status === "settled";
  const review = !settled && FINISHED.includes(payout.status);
  return <Card>
    <Badge title={settled ? "Settled" : review ? "Kuula review required" : payout.status === "awaiting_release" ? "Awaiting Finance" : "Settlement pending"} tone={settled ? "success" : review ? "warn" : "info"} />
    <T k="heading" values={{ to }}>{settled ? "Money sent to {{to}}" : review ? "Your payment needs a check by Kuula" : payout.status === "awaiting_release" ? "Approved. Waiting for Kuula's final payment authorization" : "Sending your money to {{to}}"}</T>
    <Progress percent={target ? (payout.totalSettled / target) * 100 : 0} />
    <T k="small" raw>{`${tr("Provider-confirmed")}: ${ugx(payout.totalSettled)} / ${ugx(target)}`}</T>
    {payout.legs.length > 1 && payout.legs.map((leg, i) => <Row key={leg.id} label={`${tr("Transfer")} ${leg.sequence}: ${tr(leg.status.replace(/_/g, " "))}`} value={ugx(leg.amount)} last={i === payout.legs.length - 1} />)}
    {!settled && <T k="small">{review ? "Kuula is reviewing this payment. Do not initiate another request." : "Funds are confirmed only after the payment provider settles them. Do not submit the offer again."}</T>}
  </Card>;
}
