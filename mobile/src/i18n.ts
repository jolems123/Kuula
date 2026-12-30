import AsyncStorage from "@react-native-async-storage/async-storage";
import i18n from "i18next";
import { initReactI18next, useTranslation } from "react-i18next";
import source from "../../src/i18n/source-ui.json";
import extra from "./strings.json";
import { parseBusinessLoanPurposes } from "../../src/app/lib/business-loan-purpose";

export const LANGUAGES = [
  { code: "en", label: "English", native: "English" },
  { code: "lg", label: "Luganda", native: "Oluganda" },
  { code: "sw", label: "Swahili", native: "Kiswahili" },
] as const;
const KEY = "kuula_lang";

void i18n.use(initReactI18next).init({
  resources: {
    en: { ui: source.en },
    lg: { ui: { ...source.lg, ...extra.lg } },
    sw: { ui: { ...source.sw, ...extra.sw } },
  },
  lng: "en", fallbackLng: "en", defaultNS: "ui", keySeparator: false, nsSeparator: false,
  interpolation: { escapeValue: false },
});

export async function restoreLanguage(): Promise<void> {
  const saved = await AsyncStorage.getItem(KEY).catch(() => null);
  if (saved && LANGUAGES.some((item) => item.code === saved)) await i18n.changeLanguage(saved);
}
export async function setLanguage(code: string): Promise<void> {
  await i18n.changeLanguage(code);
  await AsyncStorage.setItem(KEY, code).catch(() => undefined);
}
export const language = () => i18n.resolvedLanguage ?? "en";
/** Re-renders the calling component when the language changes. */
export function useLanguage(): string { return useTranslation().i18n.resolvedLanguage ?? "en"; }

type Values = Record<string, string | number>;
/** Sentences the server or the shared form checks build with numbers in them. */
const PATTERNS: Array<[RegExp, (m: RegExpExecArray) => string]> = [
  [/^(.+): enter 1–(\d+) characters\.$/, (m) => tr("{{label}}: enter 1–{{max}} characters.", { label: tr(m[1]), max: m[2] })],
  [/^Due in (\d+) days$/, (m) => tr("Due in {{count}} days", { count: m[1] })],
  [/^(\d+) days overdue$/, (m) => tr("{{count}} days overdue", { count: m[1] })],
  [/^This amount needs a longer repayment term\. Go back and select (\d+) days, then review and submit again\.$/, (m) => tr("This amount needs a longer repayment term. Go back and select {{days}} days, then review and submit again.", { days: m[1] })],
  [/^With the figures you entered, the most you can request now is (UGX [\d,]+) over (\d+) days\.$/, (m) => tr("With the figures you entered, the most you can request now is {{amount}} over {{days}} days.", { amount: m[1], days: m[2] })],
];

/** Translate app wording. Names, amounts and other customer data are passed as values. */
export function tr(source: string, values?: Values): string {
  const text = source.trim();
  if (!text || (language() === "en" && !values)) return source;
  if (text.startsWith("Business: ")) {
    const purpose = parseBusinessLoanPurposes(text);
    if (purpose) return tr("Business") + ": " + purpose.options.map((o) => (o === "Other" ? `${tr("Other business purpose")}: ${purpose.otherDetails}` : tr(o))).join("; ");
  }
  if (!values) for (const [pattern, build] of PATTERNS) { const match = pattern.exec(text); if (match) return build(match); }
  // Plurals are written out in full, so i18next must not look for its own plural forms.
  const { count, ...rest } = values ?? {};
  const template = i18n.t(text, { ns: "ui", defaultValue: text, skipInterpolation: true }) as unknown as string;
  const all: Values = count === undefined ? rest : { ...rest, count };
  return template.replace(/\{\{\s*(\w+)\s*\}\}/g, (whole, key: string) => (key in all ? String(all[key]) : whole));
}

const LOCALE: Record<string, string> = { en: "en-UG", lg: "en-GB", sw: "sw-UG" };
export const ugx = (n: number) => "UGX " + Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
export function date(value: string | number | Date | null | undefined, options: Intl.DateTimeFormatOptions = { day: "numeric", month: "short", year: "numeric" }): string {
  if (value == null || value === "") return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  try { return d.toLocaleDateString(LOCALE[language()], options); } catch { return d.toLocaleDateString("en-GB", options); }
}
export function dateTime(value: string | number | Date | null | undefined): string {
  if (value == null || value === "") return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return `${date(d)}, ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}
