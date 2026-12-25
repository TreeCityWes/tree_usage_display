import { cred, fetchJson, asArray, asRecord, num } from "@/lib/collectors/http";
import type { AdapterResult } from "@/lib/collectors/types";

/**
 * Anthropic's cost report buckets by UTC day; each result's `amount` is a
 * decimal STRING in the currency's lowest unit (cents for USD), so "123.45"
 * is $1.2345 — divide by 100. Returns dollars summed per bucket.
 */
export function parseAnthropicCostBuckets(json: unknown): { start: number; dollars: number }[] {
  const out: { start: number; dollars: number }[] = [];
  for (const raw of asArray(asRecord(json)?.data)) {
    const bucket = asRecord(raw);
    const start = Date.parse(String(bucket?.starting_at ?? ""));
    if (!Number.isFinite(start)) continue;
    let cents = 0;
    for (const result of asArray(bucket?.results)) {
      cents += num(asRecord(result)?.amount) ?? 0;
    }
    out.push({ start, dollars: cents / 100 });
  }
  return out;
}

/** Mirrors the OpenAI collector: month-to-date org spend, plus today's UTC bucket. */
export async function collectAnthropic(): Promise<AdapterResult> {
  const key = await cred("ANTHROPIC_ADMIN_KEY");
  if (!key) {
    return { status: { state: "skipped", code: "not-configured", detail: "Set ANTHROPIC_ADMIN_KEY (sk-ant-admin… Admin key, not an inference key)." } };
  }

  const now = new Date();
  const monthStartMs = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1);
  const nextMonthMs = Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1);
  const dayStartMs = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const nextDayMs = dayStartMs + 24 * 60 * 60 * 1000;
  const headers = { "x-api-key": key, "anthropic-version": "2023-06-01" };

  // One 31-limit page covers a month of 1d buckets; the pagination loop is a
  // guard against the API shrinking its page size, not an expected path.
  const buckets: { start: number; dollars: number }[] = [];
  let page: string | null = null;
  for (let i = 0; i < 3; i++) {
    const params = new URLSearchParams({
      starting_at: new Date(monthStartMs).toISOString(),
      limit: "31",
    });
    if (page) params.set("page", page);
    const { json } = await fetchJson(
      `https://api.anthropic.com/v1/organizations/cost_report?${params}`,
      { headers },
    );
    if (!Array.isArray(asRecord(json)?.data)) {
      return { status: { state: "error", code: "format-changed", detail: "Claude API cost report had no daily buckets." } };
    }
    buckets.push(...parseAnthropicCostBuckets(json));
    const root = asRecord(json);
    page = root?.has_more ? String(root.next_page ?? "") : null;
    if (!page) break;
  }

  const month = buckets.reduce((sum, b) => (b.start >= monthStartMs ? sum + b.dollars : sum), 0);
  const today = buckets.reduce((sum, b) => (b.start >= dayStartMs ? sum + b.dollars : sum), 0);

  return {
    feedId: "anthropic",
    windows: {
      day: { used: today, resetAt: nextDayMs, code: "D" },
      week: { used: month, resetAt: nextMonthMs, code: "M" },
    },
    status: {
      state: "ok",
      detail: `API org $${month.toFixed(2)} this month — not the Claude plan`,
    },
  };
}
