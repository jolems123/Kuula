import { describe, expect, it } from "vitest";
import { isSessionRejection } from "./session-end";

describe("session rejection", () => {
  it("recognises the server ending a session", () => {
    expect(isSessionRejection(401, "Session has been revoked")).toBe(true);
    expect(isSessionRejection(401, "Session is no longer valid")).toBe(true);
    expect(isSessionRejection(401, "Invalid or expired token")).toBe(true);
  });

  it("does not sign anyone out for a mistyped PIN or missing permission", () => {
    expect(isSessionRejection(401, "Wrong phone number or PIN")).toBe(false);
    expect(isSessionRejection(401, "Your current PIN or password is wrong")).toBe(false);
    expect(isSessionRejection(403, "Session has been revoked")).toBe(false);
  });
});
