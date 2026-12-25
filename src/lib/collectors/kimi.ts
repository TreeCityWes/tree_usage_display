import { isKimiCodeKey, kimiCodeCandidate, kimiPlatformKey } from "@/lib/collectors/configured";
import { fetchJson, asArray, asRecord, num } from "@/lib/collectors/http";
import type { AdapterResult, CollectorWindows } from "@/lib/collectors/types";
import { readStore } from "@/lib/store";

function quotaPct(block: Record<string, unknown> | null) {
  if (!block) return null;
  const used = num(block.used);
  const remaining = num(block.remaining);
  const limit = num(block.limit);
  let pct = used;
  if (pct === null && remaining !== null && limit) {
    pct = Math.max(0, Math.min(100, ((limit - remaining) / limit) * 100));
  }
  if (pct === null && remaining !== null) pct = Math.max(0, Math.min(100, 100 - remaining));
  if (pct === null) return null;
  const reset = block.resetTime;
  const resetAt = typeof reset === "string" ? Date.parse(reset) : num(reset);
  return {
    used: pct,
    resetAt: resetAt && Number.isFinite(resetAt) ? resetAt : undefined,
  };
}

export function parseKimiCodeUsages(json: unknown): CollectorWindows {
  const root = asRecord(json);
  const windows: CollectorWindows = {};
  const week = quotaPct(asRecord(root?.usage));
  if (week) windows.week = week;
  for (const raw of asArray(root?.limits)) {
    const item = asRecord(raw);
    const window = asRecord(item?.window);
    const detail = asRecord(item?.detail) ?? item;
    const duration = num(window?.duration);
    const unit = String(window?.timeUnit ?? "");
    const patch = quotaPct(detail);
    if (!patch) continue;
    if (duration === 300 && unit.includes("MINUTE")) windows.hour = { ...patch, code: "5H" };
  }
  return windows;
}

/** Kimi Code plan meters (sk-kimi- membership key) — the SUBSCRIPTION-page feed. */
export async function collectKimi(): Promise<AdapterResult> {
  const key = await kimiCodeCandidate();
  if (!key) {
    return { status: { state: "skipped", code: "not-configured", detail: "Set your Kimi Code membership key as MOONSHOT_API_KEY." } };
  }
  if (!isKimiCodeKey(key)) {
    return {
      status: {
        state: "skipped",
        code: "not-configured",
        detail: "Open Platform key detected — it feeds the Kimi API card; the Code plan needs a Kimi Code membership key.",
      },
    };
  }
  const { json } = await fetchJson("https://api.kimi.com/coding/v1/usages", {
    headers: { Authorization: `Bearer ${key}` },
  });
  const windows = parseKimiCodeUsages(json);
  if (!windows.hour && !windows.week) {
    return { status: { state: "error", code: "format-changed", detail: "Kimi Code usage payload had no 5-hour or weekly meters." } };
  }
  return {
    feedId: "kimi",
    windows,
    status: {
      state: "ok",
      detail: `5h ${windows.hour ? Math.round(windows.hour.used) : "—"}% · week ${windows.week ? Math.round(windows.week.used) : "—"}%`,
    },
  };
}

/** Moonshot Open Platform prepaid balance — the API-page Kimi feed. */
export async function collectKimiApi(): Promise<AdapterResult> {
  const key = await kimiPlatformKey();
  if (!key) {
    return {
      status: {
        state: "skipped",
        code: "not-configured",
        detail: "Set MOONSHOT_PLATFORM_KEY (an Open Platform key; a non-code MOONSHOT_API_KEY also works).",
      },
    };
  }
  const { json } = await fetchJson("https://api.moonshot.ai/v1/users/me/balance", {
    headers: { Authorization: `Bearer ${key}` },
  });
  const data = asRecord(asRecord(json)?.data);
  const available = num(data?.available_balance);
  if (available === null) {
    return { status: { state: "error", code: "format-changed", detail: "Balance payload missing available_balance." } };
  }

  const store = await readStore();
  // The week "limit" doubles as the balance reference: bar fill = how far below it you've drained.
  const cap = store.feeds.find((feed) => feed.source === "kimi-api")?.limits.week ?? 50;

  return {
    feedId: "kimi-api",
    windows: {
      // Negative used = balance above the budget line; the true dollars survive
      // to the display instead of capping at the configured budget.
      week: { used: cap - available, balance: available, code: "BAL" },
    },
    status: { state: "ok", detail: `$${available.toFixed(2)} remaining (Open Platform)` },
  };
}
