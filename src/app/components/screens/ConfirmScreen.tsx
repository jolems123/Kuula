import { UiText, uiLocale } from "../../../i18n/ui-text";
import { CheckCircle, Clock3, AlertTriangle, Download, ReceiptText } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useAppContext } from "../../context/AppContext";
import { api } from "../../api/client";
import { getLastPayment } from "../../lib/selection";
import { downloadReceiptPdf } from "../../lib/receipt";
import { formatUGX } from "../../lib/export";

interface Props {
  onNavigate: (screen: string) => void;
}

type ProviderState = "pending" | "settled" | "failed";

export function ConfirmScreen({ onNavigate }: Props) {
  const { state } = useAppContext();
  const token = state.session.token;
  const payment = getLastPayment();
  const [providerState, setProviderState] = useState<ProviderState>("pending");
  const [actualProviderFee, setActualProviderFee] = useState<number | null>(null);
  const [providerStatus, setProviderStatus] = useState("Waiting for provider confirmation");

  const amount = payment?.amount ?? 0;
  const reference = payment?.reference ?? "—";
  const method = payment?.method ?? "Verified Mobile Money";
  const when = payment ? new Date(payment.dateISO) : new Date();
  const dateStr = when.toLocaleDateString(uiLocale(), { day: "numeric", month: "long", year: "numeric" });
  const timeStr = when.toLocaleTimeString(uiLocale(), { hour: "2-digit", minute: "2-digit" });

  useEffect(() => {
    if (!token || !payment?.reference || payment.reference === "—") return;
    let active = true;
    let timer: number | undefined;

    const refresh = async () => {
      try {
        const { transactions } = await api.getTransactions(token);
        const transaction = transactions.find((item) => String(item.reference ?? "") === payment.reference);
        if (!active || !transaction) return;
        if (typeof transaction.providerFee === "number") setActualProviderFee(transaction.providerFee);
        const status = String(transaction.status ?? "pending").toLowerCase();
        const rawLabel = String(transaction.providerStatus ?? status).toLowerCase();
        // "unknown" means Mobile Money's answer was lost; Kuula is confirming it, not guessing.
        const statusLabel = ["unknown", "initiating", "processing", "pending"].includes(rawLabel)
          ? "Confirming with Mobile Money. Do not pay again."
          : rawLabel.replace(/_/g, " ");
        if (["completed", "settled", "paid", "success", "successful"].includes(status)) {
          setProviderState("settled");
          setProviderStatus("Provider-confirmed settlement");
          if (timer) window.clearInterval(timer);
        } else if (["failed", "declined", "cancelled", "canceled"].includes(status)) {
          setProviderState("failed");
          setProviderStatus(statusLabel || "Payment provider declined the collection");
          if (timer) window.clearInterval(timer);
        } else {
          setProviderState("pending");
          setProviderStatus(statusLabel || "Waiting for provider confirmation");
        }
      } catch {
        // Keep the last known state; the transaction endpoint can be retried on the next poll.
      }
    };

    void refresh();
    // Poll for ten minutes; after that the screen asks the customer to check back, while
    // Kuula keeps confirming the payment with Mobile Money in the background.
    const startedAt = Date.now();
    timer = window.setInterval(() => {
      if (Date.now() - startedAt > 10 * 60_000) {
        if (timer) window.clearInterval(timer);
        if (active) setProviderStatus("Still confirming. Check Transactions later; do not pay again.");
        return;
      }
      void refresh();
    }, 3000);
    return () => {
      active = false;
      if (timer) window.clearInterval(timer);
    };
  }, [token, payment?.reference]);

  const visual = useMemo(() => {
    if (providerState === "settled") return {
      Icon: CheckCircle,
      title: "Repayment Confirmed",
      subtitle: "Kuula has received provider confirmation and updated the financial transaction.",
      icon: "#14734C",
      bg: "#F0FDF4",
      text: "#166534",
    };
    if (providerState === "failed") return {
      Icon: AlertTriangle,
      title: "Repayment Not Completed",
      subtitle: "The collection did not settle. Your repayment balance is not reduced by this request.",
      icon: "#B42318",
      bg: "#FEF3F2",
      text: "#991B1B",
    };
    return {
      Icon: Clock3,
      title: "Repayment Pending",
      subtitle: "Approve the Mobile Money prompt if it is still open. Kuula will mark the repayment settled only after provider confirmation.",
      icon: "#9A6A00",
      bg: "#FFF9E5",
      text: "#725000",
    };
  }, [providerState]);

  const rows = [
    { label: "Reference", value: reference },
    { label: "Requested", value: `${dateStr} · ${timeStr}` },
    { label: "Method", value: method },
    { label: "Provider state", value: providerStatus },
    ...(payment?.loanCredit !== undefined ? [{ label: "Requested loan credit", value: formatUGX(payment.loanCredit) }, ...(payment.customerFee ? [{ label: "Disclosed customer fee", value: formatUGX(payment.customerFee) }] : [])] : []),
    ...(actualProviderFee !== null ? [{ label: "Actual provider fee", value: formatUGX(actualProviderFee) }] : []),
  ];

  const saveRecord = () => {
    const settled = providerState === "settled";
    downloadReceiptPdf({
      reference,
      title: settled ? "Repayment Receipt" : "Repayment Request Record",
      status: settled ? "Provider-confirmed settled" : providerState === "failed" ? "Not settled" : "Pending provider confirmation",
      amount,
      dateISO: when.toISOString(),
      rows: [
        { label: "Method", value: method },
        { label: "Type", value: "Loan Repayment" },
        ...rows.filter(row => ["Requested loan credit", "Disclosed customer fee", "Actual provider fee"].includes(row.label)),
        { label: "Provider state", value: providerStatus },
      ],
      footerNote: settled
        ? "This receipt reflects a repayment Kuula recorded only after payment-provider settlement confirmation."
        : "This record is not proof of repayment. Kuula reduces the outstanding balance only after payment-provider settlement confirmation.",
    });
  };

  const { Icon } = visual;

  if (!payment) {
    return (
      <div style={{ minHeight: "100%", display: "grid", placeItems: "center", padding: 24 }}>
        <div style={{ maxWidth: 360, textAlign: "center" }}>
          <ReceiptText size={44} color="#1768B5" style={{ margin: "0 auto 14px" }} />
          <h1 style={{ fontSize: 21, fontWeight: 800, color: "#132C48", margin: 0 }}><UiText text={"No repayment to show"} /></h1>
          <p style={{ fontSize: 14, color: "#526579", margin: "8px 0 20px" }}><UiText text={"You have not started a repayment here. Your past payments are in Transactions."} /></p>
          <div style={{ display: "grid", gap: 10 }}>
            <button type="button" className="kuula-primary kuula-wide-action" onClick={() => onNavigate("make-payment")}><UiText text={"Make Repayment"} /></button>
            <button type="button" className="kuula-secondary kuula-wide-action" onClick={() => onNavigate("transaction-history")}><UiText text={"View transactions"} /></button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full bg-white items-center" style={{ paddingTop: 0 }}>
      <div className="w-full flex flex-col items-center pt-8 pb-10" style={{ background: visual.bg }}>
        <div style={{ width: 96, height: 96, borderRadius: 48, background: "white", boxShadow: "0 8px 28px rgba(0,0,0,0.08)", display: "flex", alignItems: "center", justifyContent: "center", marginBottom: 16 }}>
          <Icon size={54} color={visual.icon} strokeWidth={1.6} />
        </div>
        <h1 style={{ fontSize: 26, fontWeight: 800, color: visual.text, letterSpacing: -0.5, margin: 0 }}><UiText text={visual.title} /></h1>
        <p style={{ fontSize: 13, color: visual.text, opacity: 0.85, marginTop: 6, textAlign: "center", padding: "0 24px", lineHeight: 1.55 }}><UiText text={visual.subtitle} /></p>
      </div>

      <div className="w-full px-6 -mt-6">
        <div className="rounded-2xl p-5" style={{ background: "white", boxShadow: "0 8px 32px rgba(0,0,0,0.1)" }}>
          <p style={{ fontSize: 12, color: "#56657A", textAlign: "center", margin: 0 }}><UiText text={providerState === "settled" ? "Amount Settled" : "Amount Requested"} /></p>
          <p style={{ fontSize: 40, fontWeight: 900, color: "#1F2937", textAlign: "center", letterSpacing: -1, margin: "4px 0 0" }}>{formatUGX(amount)}</p>
          <div style={{ borderTop: "1px dashed #DCE5EE", margin: "16px 0" }} />
          {rows.map((row) => (
            <div key={row.label} className="flex justify-between py-2" style={{ gap: 12 }}>
              <span style={{ fontSize: 13, color: "#56616F" }}><UiText text={row.label} /></span>
              <span style={{ fontSize: 13, fontWeight: 700, color: "#1F2937", textAlign: "right" }}>{row.value}</span>
            </div>
          ))}
        </div>
      </div>

      <div className="flex-1 flex flex-col justify-end px-6 pb-12 gap-3 w-full">
        <button onClick={saveRecord} style={{ width: "100%", height: 52, borderRadius: 14, background: providerState === "settled" ? "#1768B5" : "#42556C", color: "white", fontSize: 15, fontWeight: 700, border: "none", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", gap: 8 }}>
          <Download size={18} /> <UiText text={providerState === "settled" ? "Download Receipt" : "Download Request Record"} />
        </button>
        <button onClick={() => onNavigate(providerState === "failed" ? "make-payment" : "loan-detail")} style={{ width: "100%", height: 52, borderRadius: 14, background: "#F4F7FA", color: "#374151", fontSize: 15, fontWeight: 600, border: "none", cursor: "pointer" }}>
          <UiText text={providerState === "failed" ? "Try Again" : "View Credit"} />
        </button>
      </div>
    </div>
  );
}
