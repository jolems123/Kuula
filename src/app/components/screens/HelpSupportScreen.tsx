import { useReturnNavigation } from "../../lib/return-navigation";
import { UiText, uiText } from "../../../i18n/ui-text";
import { ArrowLeft, MessageCircle, Mail, ChevronRight, ShieldAlert, Info } from "lucide-react";
import { useTranslation } from "react-i18next";

interface Props { onNavigate: (s: string) => void; }

const FAQS = [
  { q: "How do I apply for a loan?", a: "Open the Borrow tab. Choose your amount, term, and purpose, then submit." },
  { q: "How long does approval take?", a: "Every application is reviewed by Kuula staff, so timing varies. Follow each step under Credit history; we notify you when a decision is made." },
  { q: "What is the interest rate?", a: "Kuula charges simple interest at an all-inclusive APR of up to 33.6% per year — the maximum allowed under Uganda's UMRA regulations. No compounding, no hidden fees." },
  { q: "How do I repay my loan?", a: "Pay with MTN MoMo or Airtel Money from your verified phone number. Open your loan and tap 'Make Repayment'." },
  { q: "Can I repay early?", a: "Yes. There is no early repayment penalty. You can pay any amount up to your outstanding balance." },
];

import { useState } from "react";

export function HelpSupportScreen({ onNavigate }: Props) {
  const goBack = useReturnNavigation("settings");
  const { t } = useTranslation();
  const [open, setOpen] = useState<number | null>(null);

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%", background: "#F9FAFB", paddingTop: 0 }}>
      <div style={{ display: "flex", alignItems: "center", padding: "16px 16px 14px", background: "linear-gradient(135deg, #1768B5, #103B70)" }}>
        <button onClick={goBack} aria-label={uiText("Back")} style={{ width: 36, height: 36, borderRadius: 10, background: "rgba(255,255,255,0.2)", border: "none", display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer" }}>
          <ArrowLeft size={18} color="white" />
        </button>
        <span style={{ fontSize: 17, fontWeight: 700, color: "white", marginLeft: 12 }}>{t("support.title")}</span>
      </div>

      <div style={{ flex: 1, overflowY: "auto", padding: "20px 16px 30px", display: "flex", flexDirection: "column", gap: 16 }}>
        {/* Contact options */}
        <p style={{ fontSize: 13, fontWeight: 700, color: "#374151" }}>{t("support.contactUs")}</p>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
          {[
            { Icon: MessageCircle, label: t("support.liveChat"), sub: t("support.avgResponse"), color: "#1768B5", bg: "#F1F7FC", screen: "user-support-chat" },
            { Icon: Mail, label: t("support.emailUs"), sub: "support@kuulapp.com", color: "#B45309", bg: "#FFF7ED", screen: "contact-support" },
            { Icon: ShieldAlert, label: uiText("Complaints"), sub: "complaints@kuulapp.com", color: "#B42318", bg: "#FEF2F2", screen: "contact-support" },
            { Icon: Info, label: uiText("About Kuula"), sub: uiText("Pricing, terms and privacy"), color: "#7C3AED", bg: "#F5F3FF", screen: "about-app" },
          ].map(({ Icon, label, sub, color, bg, screen }) => (
            <button key={label} onClick={() => onNavigate(screen)} style={{ background: "white", borderRadius: 14, padding: "16px 12px", border: "1px solid #F3F4F6", boxShadow: "0 2px 6px rgba(0,0,0,0.04)", cursor: "pointer", display: "flex", flexDirection: "column", alignItems: "flex-start", gap: 8 }}>
              <div style={{ width: 40, height: 40, borderRadius: 12, background: bg, display: "flex", alignItems: "center", justifyContent: "center" }}>
                <Icon size={20} color={color} />
              </div>
              <div>
                <p style={{ fontSize: 13, fontWeight: 700, color: "#1F2937", margin: 0 }}><UiText text={label} /></p>
                <p style={{ fontSize: 11, color: "#5B6B80", margin: "2px 0 0", textAlign: "left", overflowWrap: "anywhere" }}>{sub}</p>
              </div>
            </button>
          ))}
        </div>

        {/* FAQ */}
        <p style={{ fontSize: 13, fontWeight: 700, color: "#374151" }}>{t("support.faq")}</p>
        <div style={{ flexShrink: 0, background: "white", borderRadius: 16, overflow: "hidden", boxShadow: "0 2px 6px rgba(0,0,0,0.04)" }}>
          {FAQS.map((faq, i) => (
            <div key={i} style={{ borderBottom: i < FAQS.length - 1 ? "1px solid #F3F4F6" : "none" }}>
              <button aria-expanded={open === i} onClick={() => setOpen(open === i ? null : i)} style={{ width: "100%", display: "flex", alignItems: "center", gap: 12, padding: "14px 16px", background: "transparent", border: "none", cursor: "pointer", textAlign: "left" }}>
                <span style={{ fontSize: 13, fontWeight: 600, color: "#1F2937", flex: 1 }}><UiText text={faq.q} /></span>
                <ChevronRight size={14} color="#D1D5DB" style={{ transform: open === i ? "rotate(90deg)" : "none", transition: "transform 0.2s" }} />
              </button>
              {open === i && (
                <div style={{ padding: "0 16px 14px" }}>
                  <p style={{ fontSize: 12, color: "#56616F", margin: 0, lineHeight: 1.6 }}><UiText text={faq.a} /></p>
                </div>
              )}
            </div>
          ))}
        </div>

        <div style={{ padding: "12px 14px", borderRadius: 12, background: "#F1F7FC", border: "1px solid #E2EFFB" }}>
          <p style={{ fontSize: 12, color: "#374151", margin: 0 }}>{t("support.emergency")}</p>
        </div>
      </div>
    </div>
  );
}
