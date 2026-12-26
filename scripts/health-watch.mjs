// Independent of the monitored process. Read only anonymous, aggregate health.
// Keep notifications generic so a lock screen never shows usage or account data.
import { execFileSync } from "node:child_process";
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

export function classify(h) {
  if (h.state === "paused") return "paused";
  if (h.state === "starting" || h.state === "not-configured") return "waiting";
  if (!Number.isFinite(h.ageMs) || h.ageMs >= 6 * 60_000) return "stale";
  if (h.state === "down") return "down";
  if (h.state === "degraded") return Number.isInteger(h.problems) && h.problems > 1 ? "degraded-" + h.problems : "degraded";
  return h.state === "ok" && h.ready === true ? "ok" : "unready";
}

const reasons = {
  offline: "Server unreachable.",
  denied: "Health endpoint requires authentication.",
  waiting: "No active providers have reported.",
  stale: "No collection for at least six minutes.",
  down: "All active providers need attention.",
  degraded: "One or more providers need attention.",
  unready: "Check storage and server diagnostics.",
  ok: "Collection and providers are healthy again.",
};

export function transition(last, current) {
  // Suppress one-off failures and recoveries, including ordinary restarts.
  const confirmed = current === last.sample;
  const reason = current.startsWith("degraded-")
    ? current.slice("degraded-".length) + " providers need attention."
    : reasons[current];
  const changed = confirmed && current !== last.sent;
  const announce = changed && current !== "paused" &&
    (current !== "ok" || (last.sent && last.sent !== "paused"));
  return {
    state: { sample: current, sent: confirmed ? current : last.sent },
    message: announce ? reason : undefined,
  };
}

async function probe(origin) {
  try {
    const response = await fetch(new URL("/api/health?passive=1", origin), {
      signal: AbortSignal.timeout(8000), redirect: "error",
    });
    if ([401, 403].includes(response.status)) return "denied";
    return response.ok ? classify(await response.json()) : "offline";
  } catch {
    return "offline";
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const file = join(process.env.STATE_DIRECTORY, "health.json");
  let last = {};
  try {
    last = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT" && !(error instanceof SyntaxError)) throw error;
  }
  const current = await probe(process.env.MONITOR_ORIGIN);
  const { state, message } = transition(last ?? {}, current);
  if (message) {
    console.log(message);
    // A failed desktop delivery leaves the previous state in place for retry.
    if (process.env.DESKTOP_ALERTS === "1") {
      execFileSync("/usr/bin/notify-send", ["Usage Monitor", message], { timeout: 5000 });
    }
  }
  writeFileSync(file + ".tmp", JSON.stringify(state), { mode: 0o600 });
  renameSync(file + ".tmp", file);
}
