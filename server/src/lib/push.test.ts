import assert from "node:assert/strict";
import crypto from "node:crypto";
import http2 from "node:http2";
import type { AddressInfo } from "node:net";
import test from "node:test";
import { appleSender, configuredSenders, googleSender, PUSH_BODY, runPushSweep, saveDevice, signedJwt, validToken } from "./push.js";

const pem = { type: "pkcs8", format: "pem" } as const;

test("accepts only real Apple and Google phone addresses", () => {
  assert.equal(validToken("ios", "a1".repeat(32)), true);
  assert.equal(validToken("ios", "../3/device/other"), false);
  assert.equal(validToken("android", "cXyZ_12-3:APA91b" + "Q".repeat(120)), true);
  assert.equal(validToken("android", "has spaces in the middle of it"), false);
  assert.equal(validToken("web", "a1".repeat(32)), false);
  assert.equal(validToken("ios", undefined), false);
});

test("signs both kinds of key so the public key verifies them", () => {
  const verify = (jwt: string, key: crypto.VerifyKeyObjectInput | crypto.KeyObject) => {
    const [header, claims, signature] = jwt.split(".");
    return crypto.verify("sha256", Buffer.from(`${header}.${claims}`), key as crypto.KeyObject, Buffer.from(signature, "base64url"));
  };
  const ec = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
  assert.ok(verify(signedJwt({ alg: "ES256", kid: "K" }, { iss: "T" }, ec.privateKey.export(pem).toString()), { key: ec.publicKey, dsaEncoding: "ieee-p1363" }));
  const rsa = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  assert.ok(verify(signedJwt({ alg: "RS256" }, { iss: "T" }, rsa.privateKey.export(pem).toString()), rsa.publicKey));
});

test("a missing or broken key turns that platform off without throwing", () => {
  assert.deepEqual(configuredSenders({}), {});
  assert.deepEqual(configuredSenders({ FCM_SERVICE_ACCOUNT_JSON: "not json", APNS_KEY_P8: "bad", APNS_KEY_ID: "K", APNS_TEAM_ID: "T" }), {});
  const key = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey.export(pem).toString();
  assert.deepEqual(Object.keys(configuredSenders({ APNS_KEY_P8: key.replace(/\n/g, "\\n"), APNS_KEY_ID: "K", APNS_TEAM_ID: "T" })), ["ios"]);
});

test("Apple: sends the title only, and recognises a phone that removed the app", async () => {
  let status = 200;
  let seen: { path?: string; topic?: string; body?: string } = {};
  const server = http2.createServer();
  server.on("stream", (stream: http2.ServerHttp2Stream, headers) => {
    let body = "";
    stream.on("data", (part) => { body += part; });
    stream.on("end", () => { seen = { path: headers[":path"], topic: String(headers["apns-topic"]), body }; stream.respond({ ":status": status }); stream.end(status === 200 ? "" : "{}"); });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const key = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey.export(pem).toString();
    const send = appleSender(key, "K", "T", `http://127.0.0.1:${(server.address() as AddressInfo).port}`);
    assert.equal(await send("ab".repeat(32), "Your loan offer is ready", "n1"), "sent");
    assert.equal(seen.path, `/3/device/${"ab".repeat(32)}`);
    assert.equal(seen.topic, "com.kuula.app");
    assert.deepEqual(JSON.parse(seen.body!).aps.alert, { title: "Your loan offer is ready", body: PUSH_BODY });
    status = 410;
    assert.equal(await send("ab".repeat(32), "x", "n2"), "gone");
    status = 503;
    assert.equal(await send("ab".repeat(32), "x", "n3"), "failed");
  } finally { server.close(); }
});

test("Google: signs in once, sends the title only, and recognises a removed app", async (t) => {
  const calls: Array<{ url: string; body: string }> = [];
  let status = 200;
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    calls.push({ url, body: String(init.body) });
    return url.includes("oauth2") ? Response.json({ access_token: "a", expires_in: 3600 }) : Response.json({}, { status });
  });
  const private_key = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export(pem).toString();
  const send = googleSender(JSON.stringify({ project_id: "kuula-test", client_email: "x@example.test", private_key }));
  assert.equal(await send("token", "Payout sent", "n1"), "sent");
  status = 404;
  assert.equal(await send("token", "Payout sent", "n2"), "gone");
  assert.equal(calls.filter((call) => call.url.includes("oauth2")).length, 1);
  assert.deepEqual(JSON.parse(calls[1].body).message.notification, { title: "Payout sent", body: PUSH_BODY });
});

// Needs a disposable database with the migrations applied: PUSH_DB_TEST=true
test("sends each notification once, only to signed-in phones", { skip: process.env.PUSH_DB_TEST !== "true" || process.env.NODE_ENV !== "test" }, async () => {
  const { default: prisma } = await import("./prisma.js");
  const user = await prisma.user.create({ data: { fullName: "Push Test", email: `push-${crypto.randomUUID()}@kuula.test`, role: "customer" } });
  const session = () => prisma.authSession.create({ data: { userId: user.id, refreshTokenHash: crypto.randomUUID(), expiresAt: new Date(Date.now() + 3_600_000) } });
  try {
    const [a, b] = [await session(), await session()];
    const [one, two] = ["1".repeat(64), "2".repeat(64)];
    await prisma.notification.create({ data: { userId: user.id, title: "Before the phone was added", body: "x", createdAt: new Date(Date.now() - 60_000) } });
    await saveDevice(user.id, a.id, "ios", one);
    await saveDevice(user.id, b.id, "ios", two);
    await new Promise((resolve) => setTimeout(resolve, 20));
    await prisma.notification.create({ data: { userId: user.id, title: "Offer", body: "UGX 1" } });
    await prisma.notification.create({ data: { userId: user.id, title: "Already read", body: "x", isRead: true } });
    const sent: string[] = [];
    const ios = async (token: string, title: string) => { if (title === "Offer" || title === "After") sent.push(token[0] + title); return token === two && title === "After" ? "gone" as const : "sent" as const; };
    await Promise.all([runPushSweep({ ios }), runPushSweep({ ios })]);
    assert.deepEqual(sent.sort(), ["1Offer", "2Offer"]);
    await prisma.authSession.update({ where: { id: a.id }, data: { revokedAt: new Date() } });
    await prisma.notification.create({ data: { userId: user.id, title: "After", body: "x" } });
    await runPushSweep({ ios });
    assert.deepEqual(sent.slice(2), ["2After"]);
    const left = await prisma.$queryRaw<unknown[]>`SELECT 1 FROM push_devices WHERE user_id = ${user.id}::uuid`;
    assert.equal(left.length, 0, "signed-out and removed phones are forgotten");
  } finally {
    await prisma.user.delete({ where: { id: user.id } });
    await prisma.$disconnect();
  }
});
