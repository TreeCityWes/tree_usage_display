import { networkInterfaces } from "node:os";

// Use the route so the scheduler, file caches and in-flight promises live in
// exactly one module graph, even when Next separately bundles instrumentation.
const key = Symbol.for("usage-monitor.heartbeat");

export function heartbeatUrl(origin: string): string {
  const url = new URL(origin);
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const local = host === "127.0.0.1" || host === "::1" ||
    Object.values(networkInterfaces()).some((addresses) => addresses?.some((a) => a.address === host));
  if (!local || url.protocol !== "http:" || url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
    throw new Error("MONITOR_ORIGIN must be the server's local HTTP address and port.");
  }
  return new URL("/api/health", url).href;
}

export function startHeartbeat(origin: string) {
  const shared = globalThis as typeof globalThis & { [key]?: NodeJS.Timeout };
  if (shared[key]) return;
  const url = heartbeatUrl(origin);
  let failed = false;
  const poll = async () => {
    try {
      const token = process.env.DEVICE_TOKEN;
      const response = await fetch(url, {
        headers: token ? { "X-Quota-Token": token } : {},
        signal: AbortSignal.timeout(10_000), redirect: "error", cache: "no-store",
      });
      await response.body?.cancel();
      if (!response.ok) throw new Error();
      failed = false;
    } catch {
      if (!failed) console.error("Collection heartbeat failed. Check MONITOR_ORIGIN and the server listener.");
      failed = true;
    }
  };
  shared[key] = setInterval(poll, 60_000).unref();
  setTimeout(poll, 5000).unref();
}
