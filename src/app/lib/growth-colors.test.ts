import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

const app = readFileSync("src/styles/fintech-finish.css", "utf8");
const site = readFileSync("public/site/site.css", "utf8");
const palette = {
  navy: "#103B70", deep: "#0C2D54", royal: "#1768B5",
  "royal-hover": "#125394", sky: "#47B8DC", gold: "#D5AC45",
  canvas: "#F4F7FA", soft: "#EDF5FC", line: "#D5E0EC", ink: "#132C48",
};
const luminance = (hex: string) => {
  const channels = hex.slice(1).match(/../g)!.map((x) => parseInt(x, 16) / 255)
    .map((x) => x <= .04045 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4);
  return .2126 * channels[0] + .7152 * channels[1] + .0722 * channels[2];
};
const ratio = (a: string, b: string) => {
  const x = luminance(a), y = luminance(b);
  return (Math.max(x, y) + .05) / (Math.min(x, y) + .05);
};
describe("Growth cross-surface colour contract", () => {
  for (const [token, hex] of Object.entries(palette)) it(`aligns ${token} in app and marketing`, () => {
    const pattern = new RegExp(`--growth-${token}:\\s*${hex}\\b`, "i");
    expect(app).toMatch(pattern);
    expect(site).toMatch(pattern);
  });
  it("has WCAG AA normal-text contrast on principal components", () => {
    for (const [fg, bg] of [
      ["#FFFFFF", palette.royal], ["#FFFFFF", palette.navy],
      [palette.deep, palette.gold], ["#526579", palette.canvas],
      ["#166534", "#F0FDF4"], ["#79560D", "#FFF6DE"],
      ["#B42318", "#FEF3F2"], [palette.ink, palette.soft],
    ]) expect(ratio(fg, bg)).toBeGreaterThanOrEqual(4.5);
  });
});
