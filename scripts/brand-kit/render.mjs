// Render the Kuula brand kit: PNG exports, social media graphics, palette and
// brand guidelines PDF. Run build_vectors.py first.
// Usage: node scripts/brand-kit/render.mjs <kit-dir>
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || "playwright");

const KIT = path.resolve(process.argv[2]);
const P = JSON.parse(fs.readFileSync(path.join(KIT, "..", "paths.json"), "utf8"));
const C = { navy: "#103B70", deep: "#0C2D54", royal: "#1768B5", sky: "#47B8DC", gold: "#D5AC45",
  ink: "#132C48", muted: "#66788C", line: "#DAE4EE", bg: "#F4F7FA", tint: "#E2EFFB" };
const URL = "www.kuulapp.com";
const TAGLINE = "Business loans for entrepreneurs, traders and growing SMEs.";
const read = (rel) => fs.readFileSync(path.join(KIT, rel), "utf8");
const mkdir = (rel) => fs.mkdirSync(path.join(KIT, rel), { recursive: true });

const browser = await chromium.launch();
const page = await browser.newPage();

async function shot(html, w, h, rel, transparent = false) {
  await page.setViewportSize({ width: w, height: h });
  await page.setContent(`<!doctype html><html><head><style>
    *{box-sizing:border-box}html,body{margin:0;width:${w}px;height:${h}px;overflow:hidden;
    font-family:Inter,sans-serif;-webkit-font-smoothing:antialiased;${transparent ? "background:transparent" : ""}}
    </style></head><body>${html}</body></html>`);
  await page.evaluate(() => document.fonts.ready);
  mkdir(path.dirname(rel));
  await page.screenshot({ path: path.join(KIT, rel), omitBackground: transparent });
}

// ---------- 1. Logo and icon PNG exports ----------
async function rasterSvg(svgRel, pngRel, width, transparent = true, pad = 0) {
  const src = read(svgRel);
  const [, vw, vh] = src.match(/viewBox="0 0 ([\d.]+) ([\d.]+)"/).map(Number);
  const h = Math.round((width * vh) / vw);
  const body = src.replace(/width="[\d.]+" height="[\d.]+"/, `width="${width - pad * 2}" height="${h - pad * 2}"`);
  await shot(`<div style="padding:${pad}px;line-height:0">${body}</div>`, width, h, pngRel, transparent);
}

for (const layout of ["horizontal", "stacked", "legal"]) {
  for (const scheme of ["primary", "reversed", "navy", "black", "white"]) {
    const name = `kuula-logo-${layout}-${scheme}`;
    for (const w of layout === "stacked" ? [600, 1200] : [800, 2000]) {
      await rasterSvg(`01-Logo/SVG/${name}.svg`, `01-Logo/PNG/${name}-${w}px.png`, w);
    }
  }
}
// Logos on solid backgrounds (for tools that strip transparency)
for (const [scheme, bg, tag] of [["primary", "#FFFFFF", "on-white"], ["reversed", C.navy, "on-navy"]]) {
  const svg = read(`01-Logo/SVG/kuula-logo-horizontal-${scheme}.svg`).replace(/width="[\d.]+" height="[\d.]+"/, 'width="1400"');
  await shot(`<div style="width:2000px;height:900px;background:${bg};display:grid;place-items:center">${svg}</div>`,
    2000, 900, `01-Logo/PNG/kuula-logo-horizontal-${tag}-2000px.png`);
}
for (const scheme of ["primary", "reversed", "navy", "black", "white"]) {
  for (const w of [256, 1024]) await rasterSvg(`02-Icon/SVG/kuula-mark-${scheme}.svg`, `02-Icon/PNG/kuula-mark-${scheme}-${w}px.png`, w);
}
for (const v of ["rounded", "square", "circle", "white"]) {
  for (const w of [1024, 512, 192, 180, 64, 32, 16]) {
    await rasterSvg(`02-Icon/SVG/kuula-app-icon-${v}.svg`, `02-Icon/PNG/kuula-app-icon-${v}-${w}px.png`, w, true);
  }
}

// ---------- 2. Social media ----------
const markSvg = (s, a, l, extra = "") =>
  `<svg viewBox="0 0 200 200" ${extra}><path fill="${s}" d="${P.stem}"/><path fill="${a}" d="${P.arm}"/><path fill="${l}" d="${P.leg}"/></svg>`;
const logoRev = (h) => read("01-Logo/SVG/kuula-logo-horizontal-reversed.svg").replace(/width="[\d.]+" height="[\d.]+"/, `height="${h}" style="display:block"`);
const logoPri = (h) => read("01-Logo/SVG/kuula-logo-horizontal-primary.svg").replace(/width="[\d.]+" height="[\d.]+"/, `height="${h}" style="display:block"`);

// Decorative oversized mark bleeding off the right edge.
const deco = (size, right, top, op = 1) =>
  `<div style="position:absolute;right:${right}px;top:${top}px;width:${size}px;height:${size}px;opacity:${op}">
     ${markSvg(C.royal, C.gold, C.sky, `width="${size}" height="${size}" style="display:block"`)}</div>`;
const navyBg = (w, h) =>
  `position:relative;width:${w}px;height:${h}px;overflow:hidden;color:#fff;
   background:radial-gradient(${w * 0.7}px ${h * 0.9}px at 85% 10%, rgba(71,184,220,.22), transparent 60%),
   linear-gradient(140deg, ${C.navy} 0%, ${C.deep} 100%);`;

function banner(w, h, { align = "left", padL = 0.07, padR = 0.07, logoH, head, sub = URL, decoSize, decoR, decoT, safe, headMax, headSize = 34 }) {
  const s = Math.min(w / 1500, h / 500);
  logoH ??= 96 * s; decoSize ??= h * 1.25; decoR ??= -h * 0.18; decoT ??= -h * 0.12;
  const box = safe ? `left:${safe.x}px;top:${safe.y}px;width:${safe.w}px;height:${safe.h}px;` :
    `left:${w * padL}px;right:${w * padR}px;top:0;bottom:0;`;
  return `<div style="${navyBg(w, h)}">
    ${deco(decoSize, decoR, decoT, 0.95)}
    <div style="position:absolute;${box}display:flex;flex-direction:column;justify-content:center;
      align-items:${align === "center" ? "center" : "flex-start"};text-align:${align};gap:${22 * s}px">
      ${logoRev(logoH)}
      ${head ? `<div style="font-size:${headSize * s}px;font-weight:650;letter-spacing:-.01em;max-width:${headMax ?? (safe ? safe.w : w * 0.55)}px;line-height:1.2">${head}</div>` : ""}
      ${sub ? `<div style="display:flex;align-items:center;gap:${12 * s}px;font-size:${22 * s}px;font-weight:500;color:${C.tint}">
        <span style="width:${36 * s}px;height:${4 * s}px;background:${C.gold};border-radius:2px"></span>${sub}</div>` : ""}
    </div></div>`;
}

const S = "03-Social-Media";
// Profile pictures (circle-safe: content inside the central 70%)
await shot(`<div style="${navyBg(1080, 1080)}display:grid;place-items:center">
  ${markSvg("#fff", C.gold, "#fff", 'width="560" height="560" style="margin:0 0 0 20px"')}</div>`,
  1080, 1080, `${S}/Profile-Pictures/kuula-profile-navy-1080x1080.png`);
await shot(`<div style="width:1080px;height:1080px;background:#fff;display:grid;place-items:center">
  ${markSvg(C.navy, C.gold, C.navy, 'width="560" height="560" style="margin:0 0 0 20px"')}</div>`,
  1080, 1080, `${S}/Profile-Pictures/kuula-profile-white-1080x1080.png`);
await shot(`<div style="${navyBg(1080, 1080)}display:grid;place-items:center">
  ${read("01-Logo/SVG/kuula-logo-stacked-reversed.svg").replace(/width="[\d.]+" height="[\d.]+"/, 'width="640"')}</div>`,
  1080, 1080, `${S}/Profile-Pictures/kuula-profile-navy-wordmark-1080x1080.png`);

// Covers and headers
await shot(banner(1640, 624, { align: "center", padL: 0.2, padR: 0.2, logoH: 120, head: TAGLINE, headMax: 860,
  decoSize: 640, decoR: -310, decoT: -40 }), 1640, 624, `${S}/Facebook/kuula-facebook-cover-1640x624.png`);
await shot(banner(1584, 396, { padL: 0.36, padR: 0.2, logoH: 86, head: TAGLINE, headMax: 660, decoSize: 440, decoR: -170, decoT: -30 }),
  1584, 396, `${S}/LinkedIn/kuula-linkedin-banner-1584x396.png`);
await shot(banner(1500, 500, { align: "center", padL: 0.22, padR: 0.22, logoH: 96, head: TAGLINE, headMax: 720, decoSize: 540, decoR: -270, decoT: -20 }),
  1500, 500, `${S}/X-Twitter/kuula-x-header-1500x500.png`);
await shot(banner(2560, 1440, { align: "center", logoH: 150, head: TAGLINE, decoSize: 1300, decoR: -840, decoT: 60,
  safe: { x: 507, y: 509, w: 1546, h: 423 } }), 2560, 1440, `${S}/YouTube/kuula-youtube-banner-2560x1440.png`);
await shot(banner(1200, 630, { logoH: 92, head: TAGLINE, headSize: 42, headMax: 640, decoSize: 700, decoR: -330, decoT: -20, padR: 0.36 }),
  1200, 630, `${S}/Website-Link-Preview/kuula-og-image-1200x630.png`);
await shot(banner(1920, 1080, { logoH: 110, head: null, sub: null, decoSize: 1250, decoR: -420, decoT: -40 }),
  1920, 1080, `${S}/Video-Call-Backgrounds/kuula-video-background-1920x1080.png`);

// Posts
const foot = (s, dark = true) => `<div style="position:absolute;left:${80 * s}px;bottom:${70 * s}px;font-size:${26 * s}px;font-weight:600;font-weight:500;color:${dark ? C.tint : C.muted}">
  <div>${URL}</div><div style="font-size:${19 * s}px;font-weight:500;margin-top:${8 * s}px;opacity:.85">Loans subject to eligibility and approval.</div></div>`;
const chip = (t, s, dark = true) => `<span style="display:inline-flex;align-items:center;gap:${12 * s}px;padding:${16 * s}px ${26 * s}px;
  border-radius:999px;font-size:${28 * s}px;font-weight:600;${dark ? "background:rgba(255,255,255,.1);border:1.5px solid rgba(255,255,255,.22)" :
  `background:#fff;border:1.5px solid ${C.line};color:${C.ink}`}"><span style="width:${12 * s}px;height:${12 * s}px;border-radius:3px;background:${C.gold}"></span>${t}</span>`;

function post(w, h, variant) {
  const s = w / 1080;
  const pad = 80 * s;
  if (variant === "intro") return `<div style="${navyBg(w, h)}">
    ${deco(w * 0.78, -w * 0.3, h - w * 0.62, 0.9)}
    <div style="position:absolute;left:${pad}px;top:${pad}px">${logoRev(70 * s)}</div>
    <div style="position:absolute;left:${pad}px;right:${w * 0.18}px;top:${h * 0.3}px">
      <div style="width:${70 * s}px;height:${7 * s}px;background:${C.gold};border-radius:4px;margin-bottom:${36 * s}px"></div>
      <div style="font-size:${86 * s}px;font-weight:750;line-height:1.05;letter-spacing:-.03em">Business loans for entrepreneurs, traders and growing SMEs.</div>
    </div>${foot(s)}</div>`;
  if (variant === "uses") return `<div style="${navyBg(w, h)}">
    ${deco(w * 0.5, -w * 0.2, -w * 0.16, 0.5)}
    <div style="position:absolute;left:${pad}px;top:${pad}px">${logoRev(70 * s)}</div>
    <div style="position:absolute;left:${pad}px;right:${pad}px;top:${h * 0.32}px">
      <div style="font-size:${30 * s}px;font-weight:600;color:${C.sky};letter-spacing:.08em;text-transform:uppercase;margin-bottom:${22 * s}px">Finance for</div>
      <div style="font-size:${78 * s}px;font-weight:750;line-height:1.08;letter-spacing:-.03em;margin-bottom:${48 * s}px">What your business needs to grow</div>
      <div style="display:flex;flex-wrap:wrap;gap:${18 * s}px">${["Working capital", "Stock", "Equipment", "Expansion"].map((t) => chip(t, s)).join("")}</div>
    </div>${foot(s)}</div>`;
  if (variant === "apply") return `<div style="position:relative;width:${w}px;height:${h}px;overflow:hidden;background:linear-gradient(160deg,#fff 0%,${C.bg} 60%,${C.tint} 100%);color:${C.ink}">
    <div style="position:absolute;right:${-w * 0.2}px;bottom:${-w * 0.12}px;width:${w * 0.7}px;height:${w * 0.7}px;opacity:.14">
      ${markSvg(C.royal, C.gold, C.sky, `width="${w * 0.7}" height="${w * 0.7}"`)}</div>
    <div style="position:absolute;left:${pad}px;top:${pad}px">${logoPri(70 * s)}</div>
    <div style="position:absolute;left:${pad}px;right:${w * 0.15}px;top:${h * 0.29}px">
      <div style="font-size:${84 * s}px;font-weight:750;line-height:1.05;letter-spacing:-.03em;color:${C.navy}">Apply from your phone.</div>
      <div style="font-size:${40 * s}px;font-weight:500;line-height:1.35;color:${C.ink};margin-top:${30 * s}px">Tell us about your business. Our credit team reviews every application.</div>
      <div style="display:inline-block;margin-top:${50 * s}px;padding:${24 * s}px ${44 * s}px;border-radius:${16 * s}px;background:${C.royal};color:#fff;font-size:${32 * s}px;font-weight:650">Get started at ${URL}</div>
    </div>${foot(s, false)}</div>`;
}
const LI_HEAD = { intro: TAGLINE, uses: "Finance for working capital, stock, equipment and expansion.", apply: "Apply from your phone. Our credit team reviews every application." };
for (const v of ["intro", "uses", "apply"]) {
  await shot(post(1080, 1080, v), 1080, 1080, `${S}/Instagram/kuula-post-${v}-1080x1080.png`);
  await shot(post(1080, 1350, v), 1080, 1350, `${S}/Instagram/kuula-post-${v}-portrait-1080x1350.png`);
  await shot(banner(1200, 627, { logoH: 70, head: LI_HEAD[v], headSize: 50, headMax: 700, sub: `${URL} · Loans subject to eligibility and approval.`, decoSize: 640, decoR: -330, decoT: 0, padR: 0.36 }), 1200, 627, `${S}/LinkedIn/kuula-linkedin-post-${v}-1200x627.png`);
}
// Stories (Instagram, Facebook, WhatsApp Status) with top/bottom safe zones
function story(variant) {
  const w = 1080, h = 1920, s = 1;
  const dark = variant !== "apply";
  const bg = dark ? navyBg(w, h) : `position:relative;width:${w}px;height:${h}px;overflow:hidden;background:linear-gradient(170deg,#fff,${C.tint});color:${C.ink};`;
  const head = variant === "intro" ? "Business loans for entrepreneurs, traders and growing SMEs."
    : variant === "uses" ? "Finance for working capital, stock, equipment and expansion." : "Apply from your phone.";
  return `<div style="${bg}">
    ${dark ? deco(1000, -480, 1180, 0.9) : `<div style="position:absolute;right:-260px;bottom:-120px;opacity:.14">${markSvg(C.royal, C.gold, C.sky, 'width="900" height="900"')}</div>`}
    <div style="position:absolute;left:90px;top:270px">${dark ? logoRev(84) : logoPri(84)}</div>
    <div style="position:absolute;left:90px;right:120px;top:620px">
      <div style="width:84px;height:8px;background:${C.gold};border-radius:4px;margin-bottom:44px"></div>
      <div style="font-size:96px;font-weight:750;line-height:1.05;letter-spacing:-.03em;color:${dark ? "#fff" : C.navy}">${head}</div>
      ${variant === "apply" ? `<div style="font-size:44px;font-weight:500;line-height:1.35;margin-top:40px">Our credit team reviews every application.</div>` : ""}
    </div>
    <div style="position:absolute;left:90px;right:90px;bottom:300px;font-size:34px;font-weight:600;color:${dark ? C.tint : C.royal}">${URL}
      <div style="font-size:24px;font-weight:500;margin-top:12px;opacity:.85;color:${dark ? C.tint : C.muted}">Loans subject to eligibility and approval.</div></div>
  </div>`;
}
for (const v of ["intro", "uses", "apply"]) await shot(story(v), 1080, 1920, `${S}/Stories-Instagram-Facebook-WhatsApp/kuula-story-${v}-1080x1920.png`);

// ---------- 3. Colour palette ----------
const swatches = [
  ["Kuula Navy", C.navy, "Primary brand colour, headers, logo", "16, 59, 112", "86, 47, 0, 56"],
  ["Royal Blue", C.royal, "Buttons, links, primary actions", "23, 104, 181", "87, 43, 0, 29"],
  ["Sky Blue", C.sky, "Highlights, illustrations, charts", "71, 184, 220", "68, 16, 0, 14"],
  ["Growth Gold", C.gold, "Accent only, logo arm, small details", "213, 172, 69", "0, 19, 68, 16"],
  ["Ink", C.ink, "Body text", "19, 44, 72", "74, 39, 0, 72"],
  ["Cloud", C.bg, "Page backgrounds", "244, 247, 250", "2, 1, 0, 2"],
];
const swatchHtml = (sw) => `<div style="display:grid;grid-template-columns:repeat(3,1fr);gap:28px">${sw.map(([n, hex, use, rgb, cmyk]) => `
  <div style="border-radius:22px;overflow:hidden;border:1px solid ${C.line};background:#fff">
    <div style="height:170px;background:${hex}"></div>
    <div style="padding:22px 26px;color:${C.ink}"><div style="font-size:26px;font-weight:700">${n}</div>
    <div style="font-size:19px;color:${C.muted};margin:6px 0 14px">${use}</div>
    <div style="font:500 18px/1.6 Inter">HEX ${hex}<br>RGB ${rgb}<br>CMYK ${cmyk}</div></div></div>`).join("")}</div>`;
await shot(`<div style="width:1600px;height:1100px;background:${C.bg};padding:70px;font-family:Inter">
  <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:50px">
  <div style="font-size:46px;font-weight:750;color:${C.navy};letter-spacing:-.02em">Kuula colour palette</div>${logoPri(64)}</div>
  ${swatchHtml(swatches)}</div>`, 1600, 1100, "04-Colours/kuula-colour-palette.png");
fs.writeFileSync(path.join(KIT, "04-Colours/kuula-colours.css"), `/* Kuula Growth brand colours */
:root {
${swatches.map(([n, hex]) => `  --kuula-${n.toLowerCase().replace(/^kuula /, "").replace(/ /g, "-")}: ${hex};`).join("\n")}
  --kuula-success: #15864E; /* verified / success states only */
  --kuula-danger: #DC4C4C;  /* errors / overdue only */
}
`);
fs.writeFileSync(path.join(KIT, "04-Colours/kuula-colours.txt"), swatches.map(([n, hex, use, rgb, cmyk]) =>
  `${n}\n  HEX  ${hex}\n  RGB  ${rgb}\n  CMYK ${cmyk} (approximate, confirm with your printer)\n  Use  ${use}\n`).join("\n") +
  `\nStatus colours (product only)\n  Success / verified  #15864E\n  Error / overdue     #DC4C4C\n`);

// ---------- 4. Brand guidelines PDF ----------
const pageCss = `@page{size:1280px 720px;margin:0}body{margin:0;font-family:Inter;color:${C.ink};-webkit-print-color-adjust:exact;print-color-adjust:exact}
 .pg{width:1280px;height:720px;position:relative;overflow:hidden;page-break-after:always;padding:64px 72px;box-sizing:border-box;background:#fff}
 .pg:last-child{page-break-after:auto}
 .eyebrow{font-size:14px;font-weight:650;letter-spacing:.14em;text-transform:uppercase;color:${C.royal};margin-bottom:12px}
 h2{margin:0 0 18px;font-size:42px;font-weight:750;letter-spacing:-.025em;color:${C.navy}}
 p,li{font-size:17px;line-height:1.55;color:${C.ink}} .muted{color:${C.muted}}
 .num{position:absolute;right:72px;bottom:40px;font-size:13px;color:${C.muted}}
 .tile{border:1px solid ${C.line};border-radius:18px;display:grid;place-items:center}`;
const pg = (n, inner, extra = "") => `<section class="pg" style="${extra}">${inner}<div class="num">Kuula brand guidelines · ${n}</div></section>`;
const svgH = (rel, h) => read(rel).replace(/width="[\d.]+" height="[\d.]+"/, `height="${h}" style="display:block"`);
const dont = (inner, label) => `<div><div class="tile" style="height:170px;position:relative">${inner}
  <svg width="40" height="40" style="position:absolute;top:10px;right:10px"><circle cx="20" cy="20" r="18" fill="#DC4C4C"/><path d="M13 13l14 14M27 13L13 27" stroke="#fff" stroke-width="3.5" stroke-linecap="round"/></svg></div>
  <p style="font-size:15px;margin:10px 4px 0">${label}</p></div>`;
const guide = `<!doctype html><html><head><style>${pageCss}</style></head><body>
${pg(1, `${deco(900, -260, -90, 0.95)}
  <div style="position:absolute;left:80px;top:0;bottom:0;display:flex;flex-direction:column;justify-content:center;gap:28px;color:#fff">
  ${logoRev(110)}<div style="font-size:52px;font-weight:750;letter-spacing:-.03em">Brand guidelines</div>
  <div style="font-size:20px;color:${C.tint};max-width:560px;line-height:1.5">${TAGLINE}</div>
  <div style="font-size:15px;color:${C.tint};opacity:.8">Kuula Microfinance Limited · Version 1.0 · December 2026</div></div>`, navyBg(1280, 720))}
${pg(2, `<div class="eyebrow">Brand</div><h2>Who we are</h2>
  <div style="display:grid;grid-template-columns:1.2fr 1fr;gap:56px">
  <div><p>Kuula provides business loans for entrepreneurs, traders and growing SMEs in Uganda. Borrowers apply from their phone, and trained credit staff review every application.</p>
  <p>Our identity, <b>Growth</b>, is built from three separated angular strokes that form a K. The strokes rise to the right, like a business moving forward. Gold marks the step up.</p></div>
  <div style="background:${C.bg};border-radius:20px;padding:30px 34px"><div style="font-weight:700;color:${C.navy};font-size:20px;margin-bottom:10px">How we sound</div>
  <ul style="margin:0;padding-left:20px"><li><b>Clear.</b> Plain words. Real costs, real dates.</li><li><b>Respectful.</b> We speak to business owners as partners.</li>
  <li><b>Honest.</b> We never promise approval. Loans are subject to eligibility and approval.</li><li><b>Local.</b> Show real Ugandan businesses, not stock clichés.</li></ul></div></div>`)}
${pg(3, `<div class="eyebrow">Logo</div><h2>Primary logo</h2>
  <div style="display:grid;grid-template-columns:1.4fr 1fr;gap:28px;height:470px">
  <div class="tile" style="background:#fff">${svgH("01-Logo/SVG/kuula-logo-horizontal-primary.svg", 150)}</div>
  <div style="display:grid;grid-template-rows:1fr 1fr;gap:28px"><div class="tile" style="background:${C.navy};border:0">${svgH("01-Logo/SVG/kuula-logo-horizontal-reversed.svg", 84)}</div>
  <div class="tile">${svgH("01-Logo/SVG/kuula-logo-legal-primary.svg", 84)}</div></div></div>
  <p class="muted" style="margin-top:16px">Use the horizontal logo by default. Use the reversed version on navy or dark photos. Use the legal lockup on contracts, letterheads and official documents.</p>`)}
${pg(4, `<div class="eyebrow">Logo</div><h2>Variations</h2>
  <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:22px;height:250px">
  <div class="tile">${svgH("01-Logo/SVG/kuula-logo-stacked-primary.svg", 170)}</div>
  <div class="tile" style="background:${C.navy};border:0">${svgH("01-Logo/SVG/kuula-logo-stacked-reversed.svg", 170)}</div>
  <div class="tile">${svgH("02-Icon/SVG/kuula-mark-primary.svg", 150)}</div>
  <div class="tile" style="border:0">${svgH("02-Icon/SVG/kuula-app-icon-rounded.svg", 170)}</div></div>
  <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:22px;height:150px;margin-top:22px">
  <div class="tile">${svgH("01-Logo/SVG/kuula-logo-horizontal-navy.svg", 60)}</div>
  <div class="tile">${svgH("01-Logo/SVG/kuula-logo-horizontal-black.svg", 60)}</div>
  <div class="tile" style="background:#222;border:0">${svgH("01-Logo/SVG/kuula-logo-horizontal-white.svg", 60)}</div></div>
  <p class="muted">Stacked logo for square spaces. Mark and app icon where the name already appears nearby. One-colour versions for stamps, embroidery, engraving and single-colour print.</p>`)}
${pg(5, `<div class="eyebrow">Logo</div><h2>Clear space and minimum size</h2>
  <div style="display:grid;grid-template-columns:1.3fr 1fr;gap:48px;align-items:center">
  <div style="position:relative;border:2px dashed ${C.sky};padding:58px;border-radius:6px;background:${C.bg}">
    <div style="outline:1px solid ${C.line};background:#fff">${svgH("01-Logo/SVG/kuula-logo-horizontal-primary.svg", 120)}</div>
    <div style="position:absolute;left:0;top:0;width:58px;height:58px;display:grid;place-items:center;font-weight:700;color:${C.royal}">x</div></div>
  <div><p><b>Clear space.</b> Keep a margin of at least <b>x</b> on all sides, where x is the width of the K's vertical stroke. No text, edges or images in that space.</p>
  <p><b>Minimum size.</b> Horizontal logo: 100 px / 25 mm wide. Stacked logo: 60 px / 15 mm wide. Below that, use the mark or app icon (minimum 16 px).</p></div></div>`)}
${pg(6, `<div class="eyebrow">Logo</div><h2>Please don't</h2>
  <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:22px">
  ${dont(`<div style="transform:scaleX(1.45)">${svgH("01-Logo/SVG/kuula-logo-horizontal-primary.svg", 56)}</div>`, "Stretch or squash the logo")}
  ${dont(svgH("01-Logo/SVG/kuula-logo-horizontal-primary.svg", 56).replace(/#103B70/g, "#7B3FB8").replace(/#D5AC45/g, "#2DBE60"), "Change the colours")}
  ${dont(`<div style="transform:rotate(-14deg)">${svgH("01-Logo/SVG/kuula-logo-horizontal-primary.svg", 56)}</div>`, "Rotate the logo")}
  ${dont(`<div style="filter:drop-shadow(6px 6px 4px rgba(0,0,0,.45))">${svgH("01-Logo/SVG/kuula-logo-horizontal-primary.svg", 56)}</div>`, "Add shadows or effects")}
  ${dont(`<div style="background:${C.sky};padding:30px 20px;border-radius:12px">${svgH("01-Logo/SVG/kuula-logo-horizontal-primary.svg", 48)}</div>`, "Place on low-contrast colours")}
  ${dont(`<div style="background:linear-gradient(45deg,#c96,#6a9 40%,#369);width:100%;height:100%;display:grid;place-items:center;border-radius:18px">${svgH("01-Logo/SVG/kuula-logo-horizontal-white.svg", 48)}</div>`, "Place on busy images without a dark overlay")}
  ${dont(`<div style="font:800 54px Arial;color:${C.navy};letter-spacing:4px">KUULA</div>`, "Retype the wordmark in another font")}
  ${dont(`<div style="display:flex;align-items:center;gap:6px">${svgH("02-Icon/SVG/kuula-mark-primary.svg", 70)}<div style="font:700 40px Georgia;color:${C.navy}">Kuula Loans</div></div>`, "Rebuild or rearrange the parts")}
  </div>`)}
${pg(7, `<div class="eyebrow">Colour</div><h2>Colour palette</h2>
  <div style="display:grid;grid-template-columns:repeat(6,1fr);gap:16px">${swatches.map(([n, hex, use, rgb]) => `
  <div><div style="height:230px;border-radius:16px;background:${hex};border:1px solid ${C.line}"></div>
  <div style="font-weight:700;font-size:17px;margin-top:12px">${n}</div><div style="font-size:14px;color:${C.muted};line-height:1.5">${hex}<br>RGB ${rgb}</div>
  <div style="font-size:13px;margin-top:6px;line-height:1.4">${use}</div></div>`).join("")}</div>
  <p class="muted" style="margin-top:22px">Navy leads; royal blue drives action; gold is an accent, never for body text on white (low contrast). In the product, green is reserved for verified/success and red for errors/overdue.</p>`)}
${pg(8, `<div class="eyebrow">Typography</div><h2>Inter</h2>
  <div style="display:grid;grid-template-columns:1.3fr 1fr;gap:56px">
  <div><div style="font-size:84px;font-weight:750;letter-spacing:-.035em;color:${C.navy};line-height:1">Grow your business.</div>
  <div style="font-size:34px;font-weight:600;margin:26px 0 12px;letter-spacing:-.015em">Clear terms. Real costs.</div>
  <div style="font-size:18px;line-height:1.6">Body text is set in Inter Regular at 16–18 px with generous line spacing, so customers can read terms easily on a phone.</div>
  <div style="font-size:15px;font-weight:600;letter-spacing:.14em;text-transform:uppercase;color:${C.royal};margin-top:18px">Labels and eyebrows</div></div>
  <div style="background:${C.bg};border-radius:20px;padding:30px 34px"><p style="margin-top:0"><b>Headlines</b> Inter ExtraBold / Bold, tight spacing (-2 to -3%).</p>
  <p><b>Subheads</b> Inter SemiBold.</p><p><b>Body</b> Inter Regular / Medium.</p>
  <p><b>Fallback</b> Segoe UI, Arial or system sans-serif.</p><p class="muted">Inter is free under the SIL Open Font Licence: rsms.me/inter or Google Fonts.</p></div></div>`)}
${pg(9, `<div class="eyebrow">Social media</div><h2>Templates in this kit</h2>
  <div style="display:grid;grid-template-columns:1fr 1fr 1fr 0.62fr;gap:18px;align-items:start;width:78%">
  <img src="file://${KIT}/${S}/Instagram/kuula-post-intro-1080x1080.png" style="width:100%;border-radius:12px">
  <img src="file://${KIT}/${S}/Instagram/kuula-post-uses-1080x1080.png" style="width:100%;border-radius:12px">
  <img src="file://${KIT}/${S}/Instagram/kuula-post-apply-1080x1080.png" style="width:100%;border-radius:12px;border:1px solid ${C.line}">
  <img src="file://${KIT}/${S}/Stories-Instagram-Facebook-WhatsApp/kuula-story-intro-1080x1920.png" style="width:100%;border-radius:12px"></div>
  <img src="file://${KIT}/${S}/LinkedIn/kuula-linkedin-banner-1584x396.png" style="width:78%;border-radius:12px;margin-top:18px">`)}
${pg(10, `<div class="eyebrow">Social media</div><h2>Using the templates</h2>
  <div style="display:grid;grid-template-columns:1fr 1fr;gap:48px">
  <ul style="margin:0;padding-left:20px"><li>Use the navy profile picture on every platform so Kuula is recognisable at a glance.</li>
  <li>Keep "Loans subject to eligibility and approval." on any post that promotes lending.</li>
  <li>Never publish interest rates, fees, limits or approval times unless they are current, approved and match the pricing page.</li>
  <li>Use photos of real Ugandan businesses with permission. Add a navy overlay (60–80%) before placing white text.</li></ul>
  <ul style="margin:0;padding-left:20px"><li>Profile picture: 1080 × 1080, crops to a circle.</li><li>Facebook cover 1640 × 624 · X header 1500 × 500 · LinkedIn banner 1584 × 396 · YouTube 2560 × 1440.</li>
  <li>Posts 1080 × 1080 or 1080 × 1350 · Stories / WhatsApp Status 1080 × 1920 · Link preview 1200 × 630.</li>
  <li>Official contact: ${URL}. Add phone numbers only once verified.</li></ul></div>`)}
</body></html>`;
await page.setContent(guide, { waitUntil: "load" });
await page.evaluate(() => document.fonts.ready);
const gp = path.join(KIT, "05-Guidelines");
fs.mkdirSync(gp, { recursive: true });
fs.writeFileSync(path.join(KIT, "..", "guide.html"), guide);
await page.goto("file://" + path.join(KIT, "..", "guide.html"));
await page.evaluate(() => document.fonts.ready);
await page.pdf({ path: path.join(gp, "Kuula-Brand-Guidelines.pdf"), width: "1280px", height: "720px", printBackground: true });
await browser.close();
console.log("Rendered kit into", KIT);
