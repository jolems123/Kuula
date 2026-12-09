import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * Request signing for money-affecting TibaPay <-> Kuula calls.
 *
 * The bearer token proves which partner is calling; the signature proves the exact
 * method, path and body were produced by the holder of a second secret within the
 * last few minutes, and the single-use nonce stops a captured request being replayed.
 * Each direction uses its own secret so one leaked key cannot forge the other side.
 */
export const SIGNATURE_WINDOW_SECONDS = 300;
const SECRET_PATTERN = /^[A-Za-z0-9_-]{43,128}$/;
const NONCE_PATTERN = /^[A-Za-z0-9_-]{22,64}$/;

export function signingSecretValid(secret: string | undefined): secret is string {
  return typeof secret === "string" && SECRET_PATTERN.test(secret);
}

export function bodyDigest(body: Buffer | string): string {
  return createHash("sha256").update(body).digest("hex");
}

export function canonicalRequest(input: { timestamp: string; nonce: string; method: string; path: string; body: Buffer | string }): string {
  return [input.timestamp, input.nonce, input.method.toUpperCase(), input.path, bodyDigest(input.body)].join("\n");
}

export function signRequest(secret: string, input: { method: string; path: string; body: Buffer | string; now?: Date; nonce?: string }) {
  if (!signingSecretValid(secret)) throw new Error("Signing secret is not configured");
  const timestamp = String(Math.floor((input.now ?? new Date()).getTime() / 1000));
  const nonce = input.nonce ?? randomBytes(24).toString("base64url");
  const signature = createHmac("sha256", secret).update(canonicalRequest({ timestamp, nonce, method: input.method, path: input.path, body: input.body })).digest("hex");
  return { timestamp, nonce, signature };
}

export type SignatureCheck =
  | { ok: true; nonce: string; timestamp: Date }
  | { ok: false; reason: "not_configured" | "missing" | "malformed" | "stale" | "mismatch" };

export function verifySignature(secret: string | undefined, input: {
  timestamp: unknown; nonce: unknown; signature: unknown; method: string; path: string; body: Buffer | string | undefined; now?: Date;
}): SignatureCheck {
  if (!signingSecretValid(secret)) return { ok: false, reason: "not_configured" };
  const { timestamp, nonce, signature } = input;
  if (typeof timestamp !== "string" || typeof nonce !== "string" || typeof signature !== "string") return { ok: false, reason: "missing" };
  if (!/^\d{10}$/.test(timestamp) || !NONCE_PATTERN.test(nonce) || !/^[a-f0-9]{64}$/.test(signature)) return { ok: false, reason: "malformed" };
  const seconds = Number(timestamp);
  const nowSeconds = Math.floor((input.now ?? new Date()).getTime() / 1000);
  if (Math.abs(nowSeconds - seconds) > SIGNATURE_WINDOW_SECONDS) return { ok: false, reason: "stale" };
  const expected = createHmac("sha256", secret).update(canonicalRequest({ timestamp, nonce, method: input.method, path: input.path, body: input.body ?? "" })).digest();
  const supplied = Buffer.from(signature, "hex");
  if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) return { ok: false, reason: "mismatch" };
  return { ok: true, nonce, timestamp: new Date(seconds * 1000) };
}
