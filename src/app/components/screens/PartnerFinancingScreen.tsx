import { minTermForPlatform } from "../../lib/loan-terms";
import { UiText, uiText } from "../../../i18n/ui-text";
import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, ShieldCheck, FileText, Building2, CheckCircle2, CalendarDays, WalletCards } from "lucide-react";
import { BottomNav } from "../BottomNav";
import { api, type CreditProduct } from "../../api/client";
import { partnerFinancingApi } from "../../api/partner-financing";
import { useAppContext } from "../../context/AppContext";
import { getCreditUseSelection, getPartnerSelection, setCreditUseSelection, setPartnerSelection } from "../../lib/selection";

interface Props { onNavigate: (screen: string) => void; }
function money(value: number) { return `UGX ${Math.round(value).toLocaleString("en-UG")}`; }

const inputStyle: React.CSSProperties = {
  width: "100%",
  height: 47,
  border: "1px solid #DCE5EE",
  borderRadius: 13,
  padding: "0 12px",
  boxSizing: "border-box",
  outline: "none",
  background: "white",
  color: "#213128",
};

export function PartnerFinancingScreen({ onNavigate }: Props) {
  const { state } = useAppContext();
  const selected = getCreditUseSelection();
  const partner = getPartnerSelection();
  const [product, setProduct] = useState<CreditProduct | null>(null);
  const [amount, setAmount] = useState(selected?.minAmount ?? 50_000);
  const [termDays, setTermDays] = useState(selected ? minTermForPlatform(selected.minTermDays) : 90);
  const [monthlyIncome, setMonthlyIncome] = useState(0);
  const [monthlyExpenses, setMonthlyExpenses] = useState(0);
  const [existingDebtPayment, setExistingDebtPayment] = useState(0);
  const [reference, setReference] = useState("");
  const [purpose, setPurpose] = useState(selected?.productName ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState<{ id: string; applicationId: string; message: string } | null>(null);

  useEffect(() => {
    if (!state.session.token || !selected) return;
    api.creditProducts(state.session.token, "UG").then(({ products }) => {
      const match = products.find((entry) => entry.code === selected.productCode) ?? null;
      setProduct(match);
      if (match) {
        setAmount(Math.max(match.minAmount, Math.min(match.customerLimit, selected.minAmount || match.minAmount)));
        setTermDays(minTermForPlatform(match.minTermDays));
      }
    }).catch((err) => setError(err instanceof Error ? err.message : "Could not load the selected credit product."));
  }, [state.session.token, selected?.productCode]);

  const effective = product ?? (selected ? {
    code: selected.productCode,
    name: selected.productName,
    minAmount: selected.minAmount,
    customerLimit: selected.customerLimit,
    minTermDays: selected.minTermDays,
    maxTermDays: selected.maxTermDays,
  } : null);
  const minTermDays = minTermForPlatform(effective?.minTermDays ?? 0);
  const maxAmount = effective ? Math.max(effective.minAmount, effective.customerLimit) : 0;
  const disposableIncome = monthlyIncome - monthlyExpenses - existingDebtPayment;
  const valid = Boolean(
    effective && partner && reference.trim() && purpose.trim() &&
    amount >= effective.minAmount && amount <= maxAmount &&
    termDays >= minTermDays && termDays <= effective.maxTermDays &&
    monthlyIncome > 0 && monthlyExpenses >= 0 && existingDebtPayment >= 0 && disposableIncome > 0
  );

  const termOptions = useMemo(() => {
    if (!effective) return [90, 180, 365];
    const candidates = [minTermDays, 90, 120, 180, 270, 365, effective.maxTermDays];
    return Array.from(new Set(candidates.filter((days) => days >= minTermDays && days <= effective.maxTermDays))).sort((a, b) => a - b);
  }, [minTermDays, effective?.maxTermDays]);

  const submit = async () => {
    if (!state.session.token || !selected || !partner || !effective || !valid || busy) return;
    setBusy(true); setError("");
    try {
      const response = await partnerFinancingApi.submit(state.session.token, {
        marketCode: "UG",
        productCode: selected.productCode,
        partnerCode: partner.partnerCode,
        partnerLocationId: partner.locationId ?? null,
        invoiceReference: reference.trim(),
        purpose: purpose.trim(),
        amount,
        termDays,
        declaredMonthlyIncome: monthlyIncome,
        declaredMonthlyExpenses: monthlyExpenses,
        existingDebtPayment,
        externalReference: `${selected.productCode}-${reference.trim()}`,
      });
      setSuccess({ id: response.request.id, applicationId: response.request.applicationId, message: response.request.message });
      setCreditUseSelection(null);
      setPartnerSelection(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not submit financing request.");
    } finally {
      setBusy(false);
    }
  };

  if (!selected || !partner) {
    return <div style={{ height: "100%", display: "grid", placeItems: "center", background: "#F4F7FA", padding: 24 }}>
      <div style={{ textAlign: "center", maxWidth: 340 }}>
        <Building2 size={34} color="#1768B5" />
        <h2 style={{ color: "#132C48" }}><UiText text={"Choose a product and partner first"} /></h2>
        <button onClick={() => onNavigate("quick-actions")} style={{ height: 46, padding: "0 18px", border: 0, borderRadius: 13, background: "#1768B5", color: "white", fontWeight: 800 }}><UiText text={"Browse credit uses"} /></button>
      </div>
    </div>;
  }

  return (
    <div style={{ height: "100%", display: "flex", flexDirection: "column", background: "#F4F7FA" }}>
      <header style={{ background: "#1768B5", color: "white", padding: "16px 16px 20px" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <button onClick={() => onNavigate("partner-network")} aria-label={uiText("Back")} style={{ width: 40, height: 40, borderRadius: 13, border: "1px solid rgba(255,255,255,.18)", background: "rgba(255,255,255,.12)", color: "white" }}><ArrowLeft size={19} /></button>
          <div><div style={{ fontSize: 11, opacity: .7, fontWeight: 800 }}><UiText text={"RESTRICTED-PURPOSE CREDIT"} /></div><h1 style={{ margin: "2px 0 0", fontSize: 20 }}>{selected.productName}</h1></div>
        </div>
      </header>

      <main style={{ flex: 1, overflowY: "auto", padding: "16px 16px 96px" }}>
        {success ? (
          <div style={{ background: "white", border: "1px solid #DDE8E2", borderRadius: 20, padding: 22, textAlign: "center" }}>
            <span style={{ width: 58, height: 58, borderRadius: 20, background: "#E7F1FA", color: "#1768B5", display: "grid", placeItems: "center", margin: "0 auto" }}><CheckCircle2 size={30} /></span>
            <h2 style={{ margin: "14px 0 6px", color: "#173025", fontSize: 19 }}><UiText text={"Application created"} /></h2>
            <p style={{ margin: 0, color: "#6B7971", fontSize: 12, lineHeight: 1.6 }}><UiText text={success.message} /></p>
            <div style={{ marginTop: 12, fontSize: 10.5, color: "#56657A" }}><UiText text={"Partner request: "} />{success.id}</div>
            <div style={{ marginTop: 4, fontSize: 10.5, color: "#56657A" }}><UiText text={"Credit application: "} />{success.applicationId}</div>
            <button onClick={() => onNavigate("customer-officer-assigned")} style={{ width: "100%", height: 48, border: 0, borderRadius: 14, background: "#1768B5", color: "white", fontWeight: 800, marginTop: 18 }}><UiText text={"Track application"} /></button>
          </div>
        ) : <>
          <section style={{ background: "white", border: "1px solid #DFE7F0", borderRadius: 18, padding: 15 }}>
            <div style={{ fontSize: 10.5, color: "#7B877F", fontWeight: 800 }}><UiText text={"PAYEE"} /></div>
            <div style={{ fontSize: 15, color: "#1A2D22", fontWeight: 900, marginTop: 3 }}>{partner.locationName ?? partner.partnerName}</div>
            <div style={{ fontSize: 11, color: "#6D7A72", marginTop: 3 }}>{partner.partnerName}<UiText text={" · Kuula partner verification required before settlement"} /></div>
          </section>

          <section style={{ marginTop: 12, background: "#FFF6DE", border: "1px solid #EFE0A4", borderRadius: 16, padding: 14, display: "flex", gap: 10 }}>
            <ShieldCheck size={20} color="#7B6418" style={{ flexShrink: 0 }} />
            <p style={{ margin: 0, color: "#695B2B", fontSize: 11.5, lineHeight: 1.5 }}><UiText text={"Submitting this application does not move money. Kuula must verify the invoice/order and payee, complete the three-level review, present an offer, and receive your agreement before any partner settlement starts."} /></p>
          </section>

          <section style={{ marginTop: 14, background: "white", border: "1px solid #DFE7F0", borderRadius: 18, padding: 16 }}>
            <label style={{ fontSize: 11, fontWeight: 800, color: "#475569" }}><UiText text={"AMOUNT"} /></label>
            <div className="kuula-input-group kuula-input-group--amount" style={{ marginTop: 7 }}>
              <span style={{ color: "#66756C", fontWeight: 800 }}><UiText text={"UGX"} /></span>
              <input type="number" value={amount} min={effective?.minAmount ?? 0} max={maxAmount} onChange={(e) => setAmount(Math.max(0, Math.round(Number(e.target.value) || 0)))} style={{ border: 0, outline: 0, fontSize: 28, fontWeight: 900, color: "#1768B5", width: "100%", background: "transparent" }} />
            </div>
            <input type="range" min={effective?.minAmount ?? 0} max={maxAmount || 1} step={10_000} value={Math.min(Math.max(amount, effective?.minAmount ?? 0), maxAmount || amount)} onChange={(e) => setAmount(Number(e.target.value))} style={{ width: "100%", marginTop: 10, accentColor: "#1768B5" }} />
            <div style={{ display: "flex", justifyContent: "space-between", color: "#87928B", fontSize: 10 }}><span>{money(effective?.minAmount ?? 0)}</span><span><UiText text={"Available limit "} />{money(maxAmount)}</span></div>
          </section>

          <section style={{ marginTop: 12, background: "white", border: "1px solid #DFE7F0", borderRadius: 18, padding: 16 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 10 }}><CalendarDays size={18} color="#1768B5"/><strong style={{ fontSize: 12, color: "#334155" }}><UiText text={"Repayment term"} /></strong></div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              {termOptions.map((days) => <button key={days} type="button" onClick={() => setTermDays(days)} style={{ border: termDays === days ? "2px solid #1768B5" : "1px solid #DCE5EE", background: termDays === days ? "#E7F1FA" : "white", color: "#132C48", borderRadius: 12, padding: "9px 12px", fontWeight: 800 }}>{days}<UiText text={" days"} /></button>)}
            </div>
          </section>

          <section style={{ marginTop: 12, background: "white", border: "1px solid #DFE7F0", borderRadius: 18, padding: 16 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 10 }}><WalletCards size={18} color="#1768B5"/><strong style={{ fontSize: 12, color: "#334155" }}><UiText text={"Affordability information"} /></strong></div>
            <p style={{ fontSize: 11, color: "#78867E", lineHeight: 1.45, margin: "0 0 12px" }}><UiText text={"Use your normal monthly amounts. Kuula rechecks affordability before any offer and again before settlement."} /></p>
            <div style={{ display: "grid", gap: 10 }}>
              <label style={{ fontSize: 11, fontWeight: 800, color: "#475569" }}><UiText text={"MONTHLY INCOME (UGX)"} /><input type="number" min={0} value={monthlyIncome || ""} onChange={(e) => setMonthlyIncome(Math.max(0, Math.round(Number(e.target.value) || 0)))} style={{ ...inputStyle, marginTop: 6 }} placeholder="e.g. 1,200,000" /></label>
              <label style={{ fontSize: 11, fontWeight: 800, color: "#475569" }}><UiText text={"MONTHLY ESSENTIAL EXPENSES (UGX)"} /><input type="number" min={0} value={monthlyExpenses || ""} onChange={(e) => setMonthlyExpenses(Math.max(0, Math.round(Number(e.target.value) || 0)))} style={{ ...inputStyle, marginTop: 6 }} placeholder="e.g. 600,000" /></label>
              <label style={{ fontSize: 11, fontWeight: 800, color: "#475569" }}><UiText text={"OTHER MONTHLY DEBT PAYMENTS (UGX)"} /><input type="number" min={0} value={existingDebtPayment || ""} onChange={(e) => setExistingDebtPayment(Math.max(0, Math.round(Number(e.target.value) || 0)))} style={{ ...inputStyle, marginTop: 6 }} placeholder={uiText("0 if none")} /></label>
            </div>
            <div style={{ marginTop: 11, borderRadius: 12, padding: 11, background: disposableIncome > 0 ? "#EEF8F2" : "#FFF1F1", color: disposableIncome > 0 ? "#1768B5" : "#9C3737", fontSize: 11.5, fontWeight: 800 }}><UiText text={"Declared monthly amount remaining after expenses and debt: "} />{money(Math.max(0, disposableIncome))}</div>
          </section>

          <section style={{ marginTop: 12, background: "white", border: "1px solid #DFE7F0", borderRadius: 18, padding: 16 }}>
            <label style={{ fontSize: 11, fontWeight: 800, color: "#475569" }}><UiText text={"INVOICE / ORDER / BILL REFERENCE"} /></label>
            <div style={{ position: "relative", marginTop: 8 }}><FileText size={18} color="#74837A" style={{ position: "absolute", left: 13, top: 14 }} /><input value={reference} onChange={(e) => setReference(e.target.value)} placeholder={uiText("e.g. INV-20481")} style={{ ...inputStyle, paddingLeft: 42 }} /></div>
            <label style={{ display: "block", fontSize: 11, fontWeight: 800, color: "#475569", marginTop: 15 }}><UiText text={"WHAT IS THIS FINANCING FOR?"} /></label>
            <textarea value={purpose} onChange={(e) => setPurpose(e.target.value)} rows={3} placeholder={uiText("Describe the treatment, farm inputs, fees or purchase")} style={{ width: "100%", border: "1px solid #DCE5EE", borderRadius: 13, padding: 12, marginTop: 8, resize: "none", boxSizing: "border-box" }} />
          </section>

          {error && <div role="alert" style={{ marginTop: 12, background: "#FFF1F1", color: "#9C3737", padding: 12, borderRadius: 13, fontSize: 12 }}><UiText text={error} /></div>}
          <button onClick={() => void submit()} disabled={!valid || busy} style={{ width: "100%", height: 52, border: 0, borderRadius: 15, marginTop: 16, background: valid && !busy ? "#1768B5" : "#CAD6CF", color: "white", fontWeight: 900 }}><UiText text={busy ? "Submitting application…" : "Submit credit application"} /></button>
        </>}
      </main>
      <BottomNav active="borrow" onNavigate={onNavigate} />
    </div>
  );
}
