import { env, fetchJson, asArray, asRecord, num } from "@/lib/collectors/http";
import type { AdapterResult, CollectorWindows } from "@/lib/collectors/types";
import { readStore } from "@/lib/store";

function isKimiCodeKey(key: string) {
  return key.startsWith("sk-kimi-");
}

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
    if (duration === 300 && unit.includes("MINUTE")) windows.hour = patch;
  }
  return windows;
}

async function collectKimiCode(key: string): Promise<AdapterResult> {
  const { json } = await fetchJson("https://api.kimi.com/coding/v1/usages", {
    headers: { Authorization: `Bearer ${key}` },
  });
  const windows = parseKimiCodeUsages(json);
  if (!windows.hour && !windows.week) {
    return { status: { state: "error", detail: "Kimi Code usage payload had no 5-hour or weekly meters." } };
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

async function collectKimiBalance(key: string): Promise<AdapterResult> {
  const { json } = await fetchJson("https://api.moonshot.ai/v1/users/me/balance", {
    headers: { Authorization: `Bearer ${key}` },
  });
  const data = asRecord(asRecord(json)?.data);
  const available = num(data?.available_balance);
  if (available === null) {
    return { status: { state: "error", detail: "Balance payload missing available_balance." } };
  }

  const store = await readStore();
  const limits = store.feeds.find((feed) => feed.id === "kimi")?.limits ?? { hour: 10, day: 25, week: 50 };
  const spent = (cap: number) => Math.max(0, cap - available);

  return {
    feedId: "kimi",
    windows: {
      hour: { used: spent(limits.hour) },
      day: { used: spent(limits.day) },
      week: { used: spent(limits.week) },
    },
    status: { state: "ok", detail: `$${available.toFixed(2)} remaining (Open Platform)` },
  };
}

export async function collectKimi(): Promise<AdapterResult> {
  const key = env("MOONSHOT_API_KEY") || env("KIMI_API_KEY") || env("KIMI_CODING_API_KEY");
  if (!key) {
    return { status: { state: "skipped", detail: "Set a Kimi Code sk-kimi- key as MOONSHOT_API_KEY." } };
  }
  return isKimiCodeKey(key) ? collectKimiCode(key) : collectKimiBalance(key);
}
