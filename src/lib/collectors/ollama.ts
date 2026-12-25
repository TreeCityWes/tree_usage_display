import { asRecord, cred, fetchJson, num, withAdvice } from "@/lib/collectors/http";
import type { AdapterResult, CollectorWindows } from "@/lib/collectors/types";
import type { CollectorWindowPatch } from "@/lib/quotas";

/**
 * Ollama Cloud plan credits. Published API: https://docs.ollama.com/api/balance
 *
 *   GET https://ollama.com/api/balance     Authorization: Bearer <key>
 *   200 { "included": { "balance_usd": 72.5, "allowance_usd": 100,
 *                       "period": { "from": "2026-09-15T09:30:00Z", "until": "2026-10-15T09:30:00Z" } },
 *         "purchased": { "balance_usd": 25 } }
 *   200 on a plan from before monthly credits:
 *       { "included": { "session": { "remaining_percent": 75, "resets_at": "2026-10-01T07:00:00Z" },
 *                       "weekly":  { "remaining_percent": 40, "resets_at": "2026-10-05T00:00:00Z" } },
 *         "purchased": { "balance_usd": 25 } }
 *   401 bad key, 403 account suspended, 429 (10 requests a minute), 503: { "error": "…" }
 *
 * The meter is the included allowance. Purchased credits have no total to
 * measure against, so they are only named in the status. The docs do not give
 * the old session's length; Ollama's pricing page described it as 5 hours.
 */
const BALANCE_URL = "https://ollama.com/api/balance";

function time(value: unknown): number | undefined {
  const at = typeof value === "string" ? Date.parse(value) : NaN;
  return Number.isFinite(at) ? at : undefined;
}

function legacyWindow(raw: unknown, code: string): CollectorWindowPatch | undefined {
  const limit = asRecord(raw);
  const left = num(limit?.remaining_percent);
  return left === null ? undefined : { used: 100 - left, resetAt: time(limit?.resets_at), code };
}

export type OllamaBalance = { windows: CollectorWindows; purchased: number };

/** Null when the reply has no `included` block; empty windows when it includes nothing to measure. */
export function parseOllamaBalance(json: unknown): OllamaBalance | null {
  const root = asRecord(json);
  const included = asRecord(root?.included);
  if (!included) return null;
  const windows: CollectorWindows = {};
  const allowance = num(included.allowance_usd);
  const balance = num(included.balance_usd);
  if (allowance !== null && allowance > 0 && balance !== null) {
    windows.week = {
      used: 100 - (balance * 100) / allowance,
      resetAt: time(asRecord(included.period)?.until),
      code: "M",
    };
  } else {
    const session = legacyWindow(included.session, "5H");
    const weekly = legacyWindow(included.weekly, "W");
    if (session) windows.hour = session;
    if (weekly) windows.week = weekly;
  }
  return { windows, purchased: num(asRecord(root?.purchased)?.balance_usd) ?? 0 };
}

export async function collectOllama(): Promise<AdapterResult> {
  const key = await cred("OLLAMA_API_KEY");
  if (!key) {
    return { status: { state: "skipped", code: "not-configured", detail: "Set OLLAMA_API_KEY (a key from ollama.com/settings/keys)." } };
  }

  const { json } = await fetchJson(BALANCE_URL, { headers: { Authorization: `Bearer ${key}` } }).catch(
    withAdvice({
      401: "Ollama did not accept this key. Create a new one at ollama.com/settings/keys.",
      403: "Ollama says this account is suspended.",
    }),
  );
  const parsed = parseOllamaBalance(json);
  if (!parsed) return { status: { state: "error", code: "format-changed", detail: "Ollama's reply had no included credits." } };

  const { windows, purchased } = parsed;
  const extra = purchased > 0 ? [`$${purchased.toFixed(2)} of bought credits left`] : [];
  const { hour, week } = windows;
  if (!hour && !week) {
    return {
      status: { state: "skipped", code: "no-plan", title: "This Ollama plan includes no credits to measure", detail: ["This plan includes no credits, so there is nothing to measure", ...extra].join(" · ") },
    };
  }
  const meters = [
    ...(hour ? [`5h ${Math.round(hour.used)}%`] : []),
    ...(week ? [`${week.code === "M" ? "month" : "week"} ${Math.round(week.used)}%`] : []),
  ];
  return { feedId: "ollama", windows, status: { state: "ok", detail: [...meters, ...extra].join(" · ") } };
}
