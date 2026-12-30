import crypto from "node:crypto";
import http2 from "node:http2";
import prisma from "./prisma.js";

/**
 * Alerts on customers' phones, sent straight to Apple and Google.
 *
 * The worker reads the notifications table, so every existing notification also reaches the
 * phone and no other code has to know about it. Only the title is sent: amounts and
 * reasons stay inside the app. Without credentials nothing is sent and the in-app list
 * keeps working as before.
 *
 *   FCM_SERVICE_ACCOUNT_JSON   Firebase service account (Android)
 *   APNS_KEY_P8, APNS_KEY_ID, APNS_TEAM_ID   Apple push key (iPhone)
 */
export type Platform = "ios" | "android";
/** `gone` means the phone no longer has the app, so its address must be forgotten. */
export type SendResult = "sent" | "gone" | "failed";
export type Sender = (token: string, title: string, notificationId: string) => Promise<SendResult>;
export type Senders = Partial<Record<Platform, Sender>>;

export const PUSH_BODY = "Open Kuula to see details.";
const BUNDLE_ID = "com.kuula.app";
const MAX_DEVICES = 10;
const TICK_MS = 15_000;

export function validToken(platform: unknown, token: unknown): platform is Platform {
  if (typeof token !== "string") return false;
  if (platform === "ios") return /^[0-9a-f]{64,200}$/i.test(token);
  return platform === "android" && /^[\w:.-]{20,4096}$/.test(token);
}

export async function saveDevice(userId: string, sessionId: string, platform: Platform, token: string): Promise<void> {
  // A phone handed to another customer stops receiving the first customer's alerts.
  await prisma.$executeRaw`
    INSERT INTO push_devices(token, platform, user_id, session_id)
    VALUES (${token}, ${platform}, ${userId}::uuid, ${sessionId}::uuid)
    ON CONFLICT (token) DO UPDATE SET
      created_at = CASE WHEN push_devices.user_id = EXCLUDED.user_id THEN push_devices.created_at ELSE EXCLUDED.created_at END,
      platform = EXCLUDED.platform, user_id = EXCLUDED.user_id, session_id = EXCLUDED.session_id, updated_at = EXCLUDED.updated_at`;
  await prisma.$executeRaw`
    DELETE FROM push_devices WHERE user_id = ${userId}::uuid AND token NOT IN (
      SELECT token FROM push_devices WHERE user_id = ${userId}::uuid ORDER BY updated_at DESC LIMIT ${MAX_DEVICES})`;
}
export async function removeDevices(userId: string, sessionId: string): Promise<void> {
  await prisma.$executeRaw`DELETE FROM push_devices WHERE user_id = ${userId}::uuid AND session_id = ${sessionId}::uuid`;
}

const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
export function signedJwt(header: { alg: "RS256" | "ES256"; kid?: string }, claims: object, key: string): string {
  const input = `${encode({ typ: "JWT", ...header })}.${encode(claims)}`;
  const signature = crypto.sign("sha256", Buffer.from(input), header.alg === "ES256" ? { key, dsaEncoding: "ieee-p1363" } : key);
  return `${input}.${signature.toString("base64url")}`;
}

export function googleSender(serviceAccountJson: string): Sender {
  const account = JSON.parse(serviceAccountJson) as { project_id: string; client_email: string; private_key: string };
  if (!account.project_id || !account.client_email || !account.private_key) throw new Error("FCM_SERVICE_ACCOUNT_JSON is incomplete");
  let access: { token: string; until: number } | null = null;
  const authorize = async () => {
    if (access && access.until > Date.now()) return access.token;
    const now = Math.floor(Date.now() / 1000);
    const url = "https://oauth2.googleapis.com/token";
    const assertion = signedJwt({ alg: "RS256" }, { iss: account.client_email, scope: "https://www.googleapis.com/auth/firebase.messaging", aud: url, iat: now, exp: now + 3600 }, account.private_key);
    const response = await fetch(url, { method: "POST", body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }), signal: AbortSignal.timeout(10_000) });
    const body = await response.json() as { access_token?: string; expires_in?: number };
    if (!response.ok || !body.access_token) throw new Error(`Google sign-in failed (${response.status})`);
    access = { token: body.access_token, until: Date.now() + ((body.expires_in ?? 3600) - 300) * 1000 };
    return access.token;
  };
  return async (token, title, notificationId) => {
    const response = await fetch(`https://fcm.googleapis.com/v1/projects/${encodeURIComponent(account.project_id)}/messages:send`, {
      method: "POST",
      headers: { Authorization: `Bearer ${await authorize()}`, "Content-Type": "application/json" },
      body: JSON.stringify({ message: { token, notification: { title, body: PUSH_BODY }, data: { notificationId }, android: { priority: "HIGH", ttl: "86400s", notification: { channel_id: "default", tag: notificationId, visibility: "PRIVATE" } } } }),
      signal: AbortSignal.timeout(10_000),
    });
    if (response.ok) return "sent";
    if (response.status === 401) access = null;
    return response.status === 404 ? "gone" : "failed";
  };
}

export function appleSender(key: string, keyId: string, teamId: string, host = "https://api.push.apple.com"): Sender {
  let jwt: { token: string; until: number } | null = null;
  // Apple rejects tokens renewed more often than every 20 minutes or older than an hour.
  const authorize = () => {
    if (!jwt || jwt.until < Date.now()) jwt = { token: signedJwt({ alg: "ES256", kid: keyId }, { iss: teamId, iat: Math.floor(Date.now() / 1000) }, key), until: Date.now() + 45 * 60_000 };
    return jwt.token;
  };
  authorize(); // a wrong key shows up at start, not at the first alert
  return (token, title, notificationId) => new Promise((resolve) => {
    const session = http2.connect(host);
    const finish = (result: SendResult) => { session.destroy(); resolve(result); };
    session.on("error", () => finish("failed"));
    session.setTimeout(10_000, () => finish("failed"));
    const request = session.request({
      ":method": "POST", ":path": `/3/device/${token}`, authorization: `bearer ${authorize()}`,
      "apns-topic": BUNDLE_ID, "apns-push-type": "alert", "apns-priority": "10", "apns-collapse-id": notificationId,
      "apns-expiration": String(Math.floor(Date.now() / 1000) + 86_400),
    });
    let status = 0;
    let reply = "";
    request.on("response", (headers) => { status = Number(headers[":status"]); });
    request.setEncoding("utf8");
    request.on("data", (part: string) => { reply += part; });
    request.on("error", () => finish("failed"));
    request.on("end", () => finish(status === 200 ? "sent" : status === 410 || reply.includes("BadDeviceToken") ? "gone" : "failed"));
    request.end(JSON.stringify({ aps: { alert: { title, body: PUSH_BODY }, sound: "default" }, notificationId }));
  });
}

export function configuredSenders(env: NodeJS.ProcessEnv = process.env): Senders {
  const senders: Senders = {};
  const pem = (value: string) => value.replace(/\\n/g, "\n").trim();
  // A mistake in one key must not stop the other platform, or the API.
  try { if (env.FCM_SERVICE_ACCOUNT_JSON) senders.android = googleSender(env.FCM_SERVICE_ACCOUNT_JSON); }
  catch { console.error("push.android_key_invalid"); }
  try { if (env.APNS_KEY_P8 && env.APNS_KEY_ID && env.APNS_TEAM_ID) senders.ios = appleSender(pem(env.APNS_KEY_P8), env.APNS_KEY_ID.trim(), env.APNS_TEAM_ID.trim()); }
  catch { console.error("push.ios_key_invalid"); }
  return senders;
}

/** Forgets the phones of ended sessions, then sends each unread notification at most once. */
export async function runPushSweep(senders: Senders): Promise<{ sent: number; failed: number }> {
  await prisma.$executeRaw`
    DELETE FROM push_devices d USING auth_sessions s
    WHERE s.id = d.session_id AND (s.revoked_at IS NOT NULL OR s.expires_at <= (NOW() AT TIME ZONE 'UTC'))`;
  const platforms = Object.keys(senders);
  const result = { sent: 0, failed: 0 };
  if (!platforms.length) return result;
  // The insert is the claim: with several API copies running, only one sends each alert.
  const claimed = await prisma.$queryRaw<Array<{ notification_id: string }>>`
    INSERT INTO push_deliveries(notification_id)
    SELECT DISTINCT n.id FROM push_devices d JOIN notifications n ON n.user_id = d.user_id
    WHERE d.platform = ANY(${platforms}) AND n.is_read = FALSE AND n.created_at >= d.created_at
      AND n.created_at > (NOW() AT TIME ZONE 'UTC') - INTERVAL '1 day'
      AND NOT EXISTS (SELECT 1 FROM push_deliveries p WHERE p.notification_id = n.id)
    LIMIT 200
    ON CONFLICT DO NOTHING
    RETURNING notification_id`;
  if (!claimed.length) return result;
  const ids = claimed.map((row) => row.notification_id);
  const jobs = await prisma.$queryRaw<Array<{ id: string; title: string; token: string; platform: Platform }>>`
    SELECT n.id, n.title, d.token, d.platform FROM notifications n JOIN push_devices d ON d.user_id = n.user_id
    WHERE n.id = ANY(${ids}::uuid[]) AND d.platform = ANY(${platforms}) AND n.created_at >= d.created_at
    ORDER BY n.created_at`;
  const send = async (job: (typeof jobs)[number]) => {
    const attempt = () => senders[job.platform]!(job.token, job.title, job.id).catch(() => "failed" as const);
    let outcome = await attempt();
    if (outcome === "failed") outcome = await attempt();
    if (outcome === "gone") await prisma.$executeRaw`DELETE FROM push_devices WHERE token = ${job.token}`;
    if (outcome === "sent") result.sent += 1; else if (outcome === "failed") result.failed += 1;
  };
  for (let i = 0; i < jobs.length; i += 10) await Promise.all(jobs.slice(i, i + 10).map(send));
  if (result.failed) console.error("push.delivery_failed", result.failed);
  return result;
}

export function startPushWorker(): () => void {
  if (process.env.NODE_ENV === "test" && process.env.ENABLE_PUSH_WORKER !== "true") return () => {};
  const senders = configuredSenders();
  let busy = false;
  let stopped = false;
  const tick = async () => {
    if (busy || stopped) return;
    busy = true;
    try { await runPushSweep(senders); }
    catch (error) { console.error("push.sweep_failed", error instanceof Error ? error.message : "unknown"); }
    finally { busy = false; }
  };
  void tick();
  const timer = setInterval(() => void tick(), TICK_MS);
  timer.unref?.();
  return () => { stopped = true; clearInterval(timer); };
}
