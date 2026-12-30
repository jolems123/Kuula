import { describe, expect, it } from "vitest";
import { getLoanTermOptions, minTermForPlatform, STORE_MIN_TERM_DAYS } from "./loan-terms";

describe("loan term options", () => {
  it("offers 30, 45, 60 days followed by the existing terms on web", () => {
    expect(getLoanTermOptions("web")).toEqual([30, 45, 60, 90, 120, 180, 365]);
  });

  it.each(["android", "ios"])("never offers a term of 60 days or less in the %s app", (platform) => {
    const terms = getLoanTermOptions(platform);
    expect(terms).toEqual([61, 90, 120, 180, 365]);
    expect(terms.every((days) => days >= STORE_MIN_TERM_DAYS)).toBe(true);
    expect(minTermForPlatform(30, platform)).toBe(61);
    expect(minTermForPlatform(90, platform)).toBe(90);
  });

  it("keeps the product minimum on the web", () => {
    expect(minTermForPlatform(30, "web")).toBe(30);
  });
});
