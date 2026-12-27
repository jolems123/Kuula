// Read-only MarzPay readiness evidence. Never initiates a collection, disbursement,
// refund or webhook. No secrets, account balances or customer identifiers are output.
import { pathToFileURL } from "node:url";
const ORIGIN = "https://wallet.wearemarz.com";
const ENDPOINT = ORIGIN + "/api/v1/balance?country=UG";
const BASE = ORIGIN + "/api/v1";

export async function inspectProvider({ app, mode, env = process.env, fetcher = fetch } = {}) {
  const result = { app, expectedMode: mode, check: "rent_advance_provider_readonly", moneyMoved: false,
    paymentVerified: false, financingAuthorised: false, ok: false };
  if (!["tendlo", "kuula"].includes(app) || !["sandbox", "live-readonly"].includes(mode))
    return { ...result, reason: "explicit_app_and_mode_required" };
  const required = ["MARZPAY_API_KEY", "MARZPAY_API_SECRET", "MARZPAY_WEBHOOK_SECRET",
    ...(app === "kuula" ? ["MARZPAY_WEBHOOK_SIGNATURE_SECRET"] : [])];
  const missing = required.filter(k => !env[k]?.trim());
  if (missing.length) return { ...result, reason: "missing_configuration", missing };
  if (env.MARZPAY_BASE_URL && env.MARZPAY_BASE_URL.trim().replace(/\/$/, "") !== BASE)
    return { ...result, reason: "unexpected_provider_base" };
  // A flag's presence/read-only provider result does not prove that the webhook
  // signing secret matches or that collection and payout permissions are active.
  const flags = app === "tendlo" ? { providersSimulate: flag(env.PROVIDERS_SIMULATE) } :
    { realMoneyEnabled: flag(env.REAL_MONEY_ENABLED), queryWebhookToken: flag(env.MARZPAY_ALLOW_QUERY_WEBHOOK_TOKEN) };
  if (app === "kuula" && flags.queryWebhookToken === true)
    return { ...result, flags, reason: "query_webhook_auth_enabled" };
  try {
    const response = await fetcher(ENDPOINT, {
      method: "GET",
      headers: { Accept: "application/json", Authorization: "Basic " +
        Buffer.from(env.MARZPAY_API_KEY.trim() + ":" + env.MARZPAY_API_SECRET.trim()).toString("base64") },
      redirect: "error",
      signal: AbortSignal.timeout(20000),
    });
    if (!response.ok) return { ...result, flags, reason: "provider_http_error", httpStatus: response.status };
    const payload = await response.json();
    const account = payload?.data?.account ?? {};
    const status = account?.status ?? {};
    const sandbox = payload?.metadata?.sandbox_mode ?? payload?.data?.metadata?.sandbox_mode ?? payload?.meta?.sandbox_mode;
    const sandboxMode = typeof sandbox === "boolean" ? sandbox : "unconfirmed";
    const modeMatches = sandboxMode === (mode === "sandbox");
    const accountActive = String(status.account_status ?? "").toLowerCase() === "active" && status.is_frozen === false;
    const raw = account?.available_balance?.raw;
    const balanceShapeValid = (typeof raw === "number" || (typeof raw === "string" && /^\d+(?:\.\d+)?$/.test(raw))) &&
      Number.isFinite(Number(raw)) && Number(raw) >= 0;
    const currency = account?.currency?.code ?? (typeof account?.currency === "string" ? account.currency : undefined);
    const currencyMatches = currency === undefined || String(currency).toUpperCase() === "UGX";
    const providerSuccess = String(payload?.status ?? "").toLowerCase() === "success";
    const ok = providerSuccess && modeMatches && accountActive && balanceShapeValid && currencyMatches;
    return { ...result, flags, ok, httpStatus: response.status, sandboxMode, accountActive, balanceShapeValid,
      currencyMatches, reason: ok ? "read_only_balance_check_passed" : "provider_evidence_incomplete_or_mode_mismatch" };
  } catch {
    // Never print error body, stack, URL, authorization header or balance.
    return { ...result, flags, reason: "provider_request_or_response_failed" };
  }
}
function flag(value) { return value === "true" ? true : value === "false" ? false : "unconfirmed"; }
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const report = await inspectProvider({ app: process.argv[2], mode: process.argv[3] });
  console.log(JSON.stringify(report));
  if (!report.ok) process.exitCode = 1;
}
