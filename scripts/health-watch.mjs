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

// For a second watcher on another machine. It only answers "can the monitor be
// reached from here", because the watcher beside the monitor reports the rest.
export const remoteReasons = {
  ...reasons,
  offline: "Unreachable from the second watcher. The host, its network or the service may be down.",
  ok: "Reachable again from the second watcher.",
};

export function transition(last, current, words = reasons) {
  // Suppress one-off failures and recoveries, including ordinary restarts.
  const confirmed = current === last.sample;
  const reason = current.startsWith("degraded-")
    ? current.slice("degraded-".length) + " providers need attention."
    : words[current];
  const changed = confirmed && current !== last.sent;
  const announce = changed && current !== "paused" &&
    (current !== "ok" || (last.sent && last.sent !== "paused"));
  return {
    state: { sample: current, sent: confirmed ? current : last.sent },
    message: announce ? reason : undefined,
  };
}

// Only the official Telegram endpoint can receive a bot token. Never log
// request URLs, API response bodies or transport exceptions.
export async function sendTelegram(token, chatId, message, request = fetch, topic = "") {
  if (!/^\d{3,}:[A-Za-z0-9_-]{20,}$/.test(token) || !/^(-?\d{1,20}|@[A-Za-z0-9_]{4,64})$/.test(chatId)) {
    throw new Error("Invalid Telegram bot token or chat ID format.");
  }
  if (topic && (!/^[1-9]\d*$/.test(topic) || !Number.isSafeInteger(Number(topic)))) {
    throw new Error("Invalid Telegram topic ID.");
  }
  let status;
  try {
    const response = await request("https://api.telegram.org/bot" + token + "/sendMessage", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        ...(topic && topic !== "1" ? { message_thread_id: Number(topic) } : {}),
        text: "📊 Usage Monitor — " + message,
      }),
      redirect: "error",
      signal: AbortSignal.timeout(8000),
    });
    status = response.status;
    if (response.ok && (await response.json()).ok === true) return;
  } catch {
    // The request URL contains a credential, so discard the full exception.
  }
  throw new Error(status ? "Telegram did not confirm delivery (HTTP " + status + ")." : "Telegram unavailable.");
}

function telegram(message) {
  const read = (name) => readFileSync(join(process.env.CREDENTIALS_DIRECTORY, name), "utf8").trim();
  const topic = process.env.TELEGRAM_TOPIC === "1" ? read("telegram-topic") : "";
  return sendTelegram(read("telegram-token"), read("telegram-chat"), message, fetch, topic);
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
  if (process.argv.includes("--test-telegram")) {
    await telegram("Test notification from the reliability watcher.");
    console.log("Telegram confirmed delivery.");
    process.exit(0);
  }
  const useTelegram = process.env.TELEGRAM_ALERTS === "1";
  const file = join(process.env.STATE_DIRECTORY, useTelegram ? "telegram-health.json" : "health.json");
  let last = {};
  try {
    last = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT" && !(error instanceof SyntaxError)) throw error;
  }
  const remote = process.env.REACHABILITY_ONLY === "1";
  const seen = await probe(process.env.MONITOR_ORIGIN);
  const current = remote && seen !== "offline" ? "ok" : seen;
  const { state, message } = transition(last ?? {}, current, remote ? remoteReasons : reasons);
  if (message) {
    console.log(message);
    // Commit the new state only after successful delivery, so failures retry.
    if (useTelegram) {
      await telegram(message);
    } else if (process.env.DESKTOP_ALERTS === "1") {
      execFileSync("/usr/bin/notify-send", ["Usage Monitor", message], { timeout: 5000 });
    }
  }
  writeFileSync(file + ".tmp", JSON.stringify(state), { mode: 0o600 });
  renameSync(file + ".tmp", file);
}
