// Lists app wording that has no Luganda or Swahili translation:  node scripts/check-strings.mjs
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
const { parse } = createRequire(import.meta.url)("@babel/parser");
const root = path.resolve(import.meta.dirname, "..");
const read = (file) => JSON.parse(fs.readFileSync(path.join(root, file), "utf8"));
const source = read("../src/i18n/source-ui.json");
const extra = read("src/strings.json");
const files = [path.join(root, "App.tsx"), ...fs.readdirSync(path.join(root, "src"), { recursive: true }).filter((f) => /\.tsx?$/.test(f)).map((f) => path.join(root, "src", f))];
const found = new Set();
// Never shown to customers, or deliberately in English (PDF documents and the agreement text).
const skipFile = /(agreement\.ts|config\.ts|theme\.ts|types\.ts|nav\.ts|secure\.ts|drafts\.ts)$/;
const wording = (text) => /[A-Za-z]{2}/.test(text) && (/^[A-Z][a-z]*[ ,.'’…]/.test(text) || /^[A-Z][a-z]+$/.test(text) || / [a-z]+ /.test(text) || /\{\{/.test(text));
for (const file of files) {
  if (skipFile.test(file)) continue;
  const code = fs.readFileSync(file, "utf8");
  const visit = (node) => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) { node.forEach(visit); return; }
    if (typeof node.type !== "string" || node.type === "ImportDeclaration" || node.type.startsWith("TS") && node.type.endsWith("Type")) return;
    if (node.type === "CallExpression" && node.callee.name === "sharePdf") return;
    if (node.type === "JSXAttribute" && ["style", "autoComplete", "textContentType", "behavior", "name", "kind", "tone"].includes(node.name.name)) return;
    const text = node.type === "JSXText" ? node.value.replace(/\s+/g, " ").trim() : node.type === "StringLiteral" ? node.value.trim() : "";
    if (text && wording(text)) found.add(text);
    for (const [key, child] of Object.entries(node)) if (!["loc", "extra", "typeAnnotation"].includes(key)) visit(child);
  };
  visit(parse(code, { sourceType: "module", plugins: ["typescript", "jsx"] }).program);
}
const missing = [...found].filter((text) => !["lg", "sw"].every((code) => source[code][text] || extra[code][text])).sort();
console.log(process.argv.includes("--json") ? JSON.stringify(missing, null, 1) : missing.join("\n"));
console.error(`${found.size} phrases, ${missing.length} without a translation`);
