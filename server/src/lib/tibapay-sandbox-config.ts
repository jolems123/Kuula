export function sandboxUrl(env: NodeJS.ProcessEnv = process.env): string {
  if (env.NODE_ENV === "production" || env.TIBAPAY_SANDBOX_DB_ENABLED !== "true") throw new Error("Local lifecycle sandbox is disabled");
  const raw = env.TIBAPAY_SANDBOX_DATABASE_URL;
  if (!raw) throw new Error("Explicit TIBAPAY_SANDBOX_DATABASE_URL required");
  const url = new URL(raw);
  if (!["postgresql:", "postgres:"].includes(url.protocol) || !["127.0.0.1","localhost","[::1]"].includes(url.hostname) || url.pathname !== "/tibapay_lifecycle_sandbox" || url.search || url.hash || !url.username) throw new Error("Dedicated loopback tibapay_lifecycle_sandbox database required");
  if (raw === env.DATABASE_URL) throw new Error("Sandbox must not use application DATABASE_URL");
  return raw;
}
