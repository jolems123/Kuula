import { afterEach, describe, expect, it, vi } from "vitest";
import { hashSearch, parseLoanDeepLink, parseSuggestedAmount, parseSuggestedTerm } from "./loan-deep-link";
import { captureReferralFromSearch, clearRememberedReferral, getRememberedReferral, normalizeReferral, REFERRAL_TTL_MS, rememberReferral } from "./referral";
import { clearReturnPath, consumeReturnScreen, peekReturnPath, rememberReturnPath, sanitizeReturnPath } from "./post-auth-redirect";

class MemoryStorage implements Storage {
  private values = new Map<string, string>();
  get length() { return this.values.size; }
  clear() { this.values.clear(); }
  getItem(key: string) { return this.values.get(key) ?? null; }
  key(index: number) { return [...this.values.keys()][index] ?? null; }
  removeItem(key: string) { this.values.delete(key); }
  setItem(key: string, value: string) { this.values.set(key, String(value)); }
}

const LIMITS = { minAmount: 50_000, maxAmount: 2_000_000, terms: [30, 45, 60, 90, 120, 180, 365] };
const ANDROID_TERMS = [61, 90, 120, 180, 365];

afterEach(() => { vi.unstubAllGlobals(); });

describe("Tendlo loan deep link parameters", () => {
  it("reads the query from a HashRouter hash", () => {
    expect(hashSearch("#/loan-apply?amount=500000&term=90&ref=tendlo")).toBe("amount=500000&term=90&ref=tendlo");
    expect(hashSearch("#/loan-apply")).toBe("");
  });

  it("seeds a valid amount, term and referral", () => {
    expect(parseLoanDeepLink("?amount=750000&term=120&ref=tendlo", LIMITS)).toEqual({ amount: 750_000, termDays: 120, referral: "tendlo" });
    expect(parseLoanDeepLink("amount=750000", LIMITS)).toEqual({ amount: 750_000, termDays: null, referral: null });
  });

  it("clamps amounts to the screen's own minimum and maximum", () => {
    expect(parseSuggestedAmount("10000", LIMITS)).toBe(50_000);
    expect(parseSuggestedAmount("50000", LIMITS)).toBe(50_000);
    expect(parseSuggestedAmount("2000000", LIMITS)).toBe(2_000_000);
    expect(parseSuggestedAmount("9000000", LIMITS)).toBe(2_000_000);
    expect(parseSuggestedAmount(" 300000 ", LIMITS)).toBe(300_000);
  });

  it("ignores malformed amounts", () => {
    for (const value of [null, "", "0", "-500000", "5e5", "500,000", "500000.5", "abc", "Infinity", "NaN", "0x1000", "9999999999999999999"]) {
      expect(parseSuggestedAmount(value, LIMITS), String(value)).toBeNull();
    }
  });

  it("uses allowed terms and snaps other values to the nearest allowed term", () => {
    expect(parseSuggestedTerm("90", LIMITS.terms)).toBe(90);
    expect(parseSuggestedTerm("100", LIMITS.terms)).toBe(90);
    expect(parseSuggestedTerm("105", LIMITS.terms)).toBe(90); // tie goes to the shorter term
    expect(parseSuggestedTerm("7", LIMITS.terms)).toBe(30);
    expect(parseSuggestedTerm("1000", LIMITS.terms)).toBe(365);
    // Android only offers terms of 61 days or more.
    expect(parseSuggestedTerm("30", ANDROID_TERMS)).toBe(61);
    expect(parseSuggestedTerm("90", ANDROID_TERMS)).toBe(90);
  });

  it("ignores malformed terms", () => {
    for (const value of [null, "", "0", "-90", "90days", "9.5", "ninety"]) expect(parseSuggestedTerm(value, LIMITS.terms), String(value)).toBeNull();
    expect(parseSuggestedTerm("90", [])).toBeNull();
  });

  it("only accepts allowlisted referral sources", () => {
    expect(normalizeReferral("tendlo")).toBe("tendlo");
    expect(normalizeReferral("TENDLO")).toBe("tendlo");
    for (const value of ["facebook", "tendlo.com", "", null, undefined, 1]) expect(normalizeReferral(value)).toBeNull();
    expect(parseLoanDeepLink("amount=100000&ref=evil", LIMITS).referral).toBeNull();
  });
});

describe("remembered referral", () => {
  it("stores only allowlisted referrals and expires them after 30 days", () => {
    vi.stubGlobal("window", { localStorage: new MemoryStorage() });
    expect(captureReferralFromSearch("?ref=someone-else")).toBeNull();
    expect(getRememberedReferral()).toBeNull();
    const now = 1_800_000_000_000;
    expect(rememberReferral("tendlo", now)).toBe("tendlo");
    expect(getRememberedReferral(now + REFERRAL_TTL_MS - 1)).toBe("tendlo");
    expect(getRememberedReferral(now + REFERRAL_TTL_MS + 1)).toBeNull();
    expect(getRememberedReferral(now)).toBeNull(); // expired entry was removed
    expect(captureReferralFromSearch("amount=1&ref=tendlo", now)).toBe("tendlo");
    clearRememberedReferral();
    expect(getRememberedReferral(now)).toBeNull();
  });
});

describe("post-auth redirect allowlist", () => {
  it("keeps the loan application destination and its allowed parameters", () => {
    expect(sanitizeReturnPath("/loan-apply?amount=500000&term=90&ref=tendlo")).toBe("/loan-apply?amount=500000&term=90&ref=tendlo");
    expect(sanitizeReturnPath("/loan-apply")).toBe("/loan-apply");
  });

  it("drops unknown or unsafe query parameters", () => {
    expect(sanitizeReturnPath("/loan-apply?amount=500000&next=https://evil.example&term=90")).toBe("/loan-apply?amount=500000&term=90");
    expect(sanitizeReturnPath("/loan-apply?amount=%3Cscript%3E&ref=tendlo")).toBe("/loan-apply?ref=tendlo");
  });

  it("rejects external, protocol-relative and script URLs", () => {
    for (const value of [
      "https://evil.example/loan-apply",
      "http://evil.example",
      "//evil.example/loan-apply",
      "/\evil.example",
      "\\evil.example",
      "javascript:alert(1)",
      "data:text/html,hi",
      "loan-apply",
      " /loan-apply",
      "/loan-apply#https://evil.example",
      "/%2F%2Fevil.example",
    ]) expect(sanitizeReturnPath(value), value).toBeNull();
  });

  it("rejects internal screens that are not on the allowlist", () => {
    for (const value of ["/admin-dashboard", "/settings", "/loan-apply/../admin-dashboard", "/constructor", "/__proto__", "/", ""]) expect(sanitizeReturnPath(value), value).toBeNull();
    for (const value of [undefined, null, 42, {}]) expect(sanitizeReturnPath(value)).toBeNull();
  });

  it("remembers, peeks and consumes the destination once", () => {
    vi.stubGlobal("window", { sessionStorage: new MemoryStorage() });
    expect(rememberReturnPath("https://evil.example")).toBe(false);
    expect(peekReturnPath()).toBeNull();
    expect(rememberReturnPath("/loan-apply?amount=500000&term=90&ref=tendlo")).toBe(true);
    expect(peekReturnPath()).toBe("/loan-apply?amount=500000&term=90&ref=tendlo");
    expect(consumeReturnScreen()).toBe("loan-apply?amount=500000&term=90&ref=tendlo");
    expect(consumeReturnScreen()).toBeNull();
    rememberReturnPath("/loan-apply");
    clearReturnPath();
    expect(peekReturnPath()).toBeNull();
  });

  it("re-validates a tampered stored value", () => {
    const sessionStorage = new MemoryStorage();
    vi.stubGlobal("window", { sessionStorage });
    sessionStorage.setItem("kuula.postAuthRedirect", "//evil.example");
    expect(consumeReturnScreen()).toBeNull();
  });
});
