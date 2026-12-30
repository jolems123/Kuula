import { File, Paths } from "expo-file-system";
import * as Print from "expo-print";
import * as Sharing from "expo-sharing";
import { Platform } from "react-native";
import { tr } from "../i18n";
import { C } from "../theme";

export interface PdfDocument { title: string; subtitle?: string; meta: Array<[string, string]>; tables?: Array<{ title: string; head: string[]; rows: string[][] }>; note?: string; filename: string }
const esc = (text: string) => text.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export function toHtml(doc: PdfDocument): string {
  const mark = `<svg width="34" height="34" viewBox="0 0 200 200"><path fill="${C.navy}" d="M0 80 65 31V147L0 200Z"/><path fill="${C.gold}" d="M77 76 177 0V52L77 128Z"/><path fill="${C.navy}" d="M75 146 125 107 200 200H116Z"/></svg>`;
  return `<!doctype html><html><head><meta charset="utf-8"><style>@page{size:A4;margin:18mm 16mm}body{font-family:-apple-system,Roboto,Helvetica,Arial,sans-serif;color:${C.ink};font-size:11.5px;line-height:1.5}
.brand{display:flex;align-items:center;gap:10px;font-size:23px;font-weight:800;border-bottom:3px solid ${C.gold};padding-bottom:12px}h1{font-size:20px;margin:18px 0 2px}h2{font-size:14px;margin:20px 0 6px;color:${C.navy}}
table{width:100%;border-collapse:collapse}td,th{text-align:left;padding:7px 8px;border-bottom:1px solid ${C.line};vertical-align:top;overflow-wrap:anywhere}th{background:${C.navy};color:#fff}thead{display:table-header-group}tr{page-break-inside:avoid}.meta td:first-child{color:${C.muted};width:38%}.note{margin-top:18px;padding:10px;background:${C.pale};border-radius:6px}footer{margin-top:22px;color:${C.muted};font-size:10px}</style></head><body>
<div class="brand">${mark}Kuula</div><h1>${esc(doc.title)}</h1>${doc.subtitle ? `<div>${esc(doc.subtitle)}</div>` : ""}
<table class="meta" style="margin-top:12px">${doc.meta.map(([label, value]) => `<tr><td>${esc(label)}</td><td><b>${esc(value)}</b></td></tr>`).join("")}</table>
${(doc.tables ?? []).map((t) => `<h2>${esc(t.title)}</h2><table><thead><tr>${t.head.map((h) => `<th>${esc(h)}</th>`).join("")}</tr></thead><tbody>${t.rows.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join("")}</tr>`).join("")}</tbody></table>`).join("")}
${doc.note ? `<div class="note">${esc(doc.note)}</div>` : ""}<footer>Kuula Microfinance Limited · support@kuulapp.com · ${esc(new Date().toISOString().slice(0, 16).replace("T", " "))} UTC</footer></body></html>`;
}

/** Makes the PDF, then opens the phone's own share sheet to save, print or send it. */
export async function sharePdf(doc: PdfDocument): Promise<void> {
  const html = toHtml(doc);
  if (Platform.OS === "web") { await Print.printAsync({ html }); return; }
  const { uri } = await Print.printToFileAsync({ html, width: 595, height: 842 });
  const target = new File(Paths.cache, doc.filename.replace(/[^A-Za-z0-9._-]/g, "-"));
  if (target.exists) target.delete();
  await new File(uri).move(target);
  await Sharing.shareAsync(target.uri, { mimeType: "application/pdf", UTI: "com.adobe.pdf", dialogTitle: tr(doc.title) });
}
