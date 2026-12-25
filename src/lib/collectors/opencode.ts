import { asRecord, cred, fetchJson, num } from "@/lib/collectors/http";
import type { AdapterResult, CollectorWindows } from "@/lib/collectors/types";

/**
 * OpenCode Go ($10/mo, opencode.ai/go) exposes the subscriber's own usage at
 * GET /zen/go/v1/usage, authed with the plan's `oc_sk_` API key — the same
 * numbers the opencode.ai/auth console shows. The payload carries three rolling
 * windows, each `{ status, percent, resetsAt }`:
 *   rolling → the 5-hour window (20% of the plan budget)
 *   weekly  → the weekly window (50%)
 *   monthly → the monthly window (100%)
 * The tool has three window slots (hour/day/week); we ride them as 5H/W/M via
 * the `code` label override, the same trick Cursor uses for its monthly meter.
 */
const USAGE_URL = "https://opencode.ai/zen/go/v1/usage";

/** One `{ percent, resetsAt }` entry → a window patch, or null when unmetered. */
export function opencodeWindow(entry: unknown, code: string): CollectorWindows[keyof CollectorWindows] | null {
  const rec = asRecord(entry);
  const used = num(rec?.percent);
  if (used === null) return null;
  const reset = rec?.resetsAt;
  const resetAt = typeof reset === "string" ? Date.parse(reset) : num(reset);
  return { used, resetAt: resetAt !== null && Number.isFinite(resetAt) ? resetAt : undefined, code };
}

export function parseOpencodeUsage(json: unknown): CollectorWindows {
  const usage = asRecord(asRecord(json)?.usage);
  if (!usage) return {};
  const out: CollectorWindows = {};
  const rolling = opencodeWindow(usage.rolling, "5H");
  const weekly = opencodeWindow(usage.weekly, "W");
  const monthly = opencodeWindow(usage.monthly, "M");
  if (rolling) out.hour = rolling;
  if (weekly) out.day = weekly;
  if (monthly) out.week = monthly;
  return out;
}

export async function collectOpencode(): Promise<AdapterResult> {
  const key = await cred("OPENCODE_API_KEY");
  if (!key) {
    return { status: { state: "skipped", code: "not-configured", detail: "Set OPENCODE_API_KEY (an oc_sk_… OpenCode Go key)." } };
  }

  const { json } = await fetchJson(USAGE_URL, { headers: { Authorization: `Bearer ${key}` } });
  const windows = parseOpencodeUsage(json);
  if (!windows.hour && !windows.day && !windows.week) {
    return {
      status: { state: "error", code: "format-changed", detail: "OpenCode usage payload had no rolling/weekly/monthly meters." },
    };
  }

  const pct = (w?: { used: number }) => (w ? Math.round(w.used) : "—");
  return {
    feedId: "opencode",
    windows,
    status: {
      state: "ok",
      detail: `5h ${pct(windows.hour)}% · wk ${pct(windows.day)}% · mo ${pct(windows.week)}%`,
    },
  };
}
