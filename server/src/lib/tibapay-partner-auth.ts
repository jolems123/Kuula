import { createHash, timingSafeEqual } from "node:crypto";

/** Dedicated read-only service credential, never a user JWT or payment key. */
export function partnerTokenMatches(header: unknown, secret: string | undefined): boolean {
  if (!secret || !/^[A-Za-z0-9_-]{43,128}$/.test(secret) || typeof header !== "string") return false;
  const match = /^Bearer ([A-Za-z0-9_-]{43,128})$/.exec(header);
  if (!match) return false;
  const hash = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(hash(match[1]), hash(secret));
}
