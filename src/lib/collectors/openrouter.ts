import { asRecord, cred, fetchJson, num, withAdvice } from "@/lib/collectors/http";
import type { AdapterResult } from "@/lib/collectors/types";
import { readStore } from "@/lib/store";

/**
 * OpenRouter prepaid credits. Published API:
 * https://openrouter.ai/docs/api/api-reference/credits/get-credits
 *
 *   GET https://openrouter.ai/api/v1/credits      Authorization: Bearer <key>
 *   200 { "data": { "total_credits": 100.5, "total_usage": 25.75,
 *                   "grant_credits"?: 250, "grant_usage"?: 102.43 } }
 *   401 { "error": { "code": 401, "message": "Missing Authentication header" } }
 *   403 { "error": { "code": 403, "message": "Only management keys can perform this operation" } }
 *
 * Both totals are lifetime dollars, so what is left is their difference. Any key
 * works for a personal account; an organization needs a management key (or one
 * an organization admin created). The docs do not say whether grants (which can
 * expire or cover only some models) are part of the totals, so they are
 * mentioned in the status and never added to the balance.
 */
const CREDITS_URL = "https://openrouter.ai/api/v1/credits";

export type OpenRouterCredits = { remaining: number; grants: number | null };

export function parseOpenRouterCredits(json: unknown): OpenRouterCredits | null {
  const data = asRecord(asRecord(json)?.data);
  const bought = num(data?.total_credits);
  const used = num(data?.total_usage);
  if (bought === null || used === null) return null;
  const granted = num(data?.grant_credits);
  return {
    remaining: bought - used,
    grants: granted === null ? null : Math.max(0, granted - (num(data?.grant_usage) ?? 0)),
  };
}

export async function collectOpenRouter(): Promise<AdapterResult> {
  const key = await cred("OPENROUTER_API_KEY");
  if (!key) {
    return { status: { state: "skipped", code: "not-configured", detail: "Set OPENROUTER_API_KEY (a key from openrouter.ai/settings/keys)." } };
  }

  const { json } = await fetchJson(CREDITS_URL, { headers: { Authorization: `Bearer ${key}` } }).catch(
    withAdvice({
      401: "OpenRouter did not accept this key. Create a new one at openrouter.ai/settings/keys.",
      403: "OpenRouter will not show credits to this key. Use a management key from openrouter.ai/settings/management-keys.",
    }),
  );
  const credits = parseOpenRouterCredits(json);
  if (!credits) {
    return { status: { state: "error", code: "format-changed", detail: "OpenRouter's reply had no total_credits and total_usage." } };
  }

  const { remaining, grants } = credits;
  const store = await readStore();
  // The week "limit" doubles as the balance reference: bar fill = how far below it you've drained.
  const cap = store.feeds.find((feed) => feed.source === "openrouter")?.limits.week ?? 20;
  const left = remaining < 0 ? `-$${Math.abs(remaining).toFixed(2)}, overdrawn` : `$${remaining.toFixed(2)} credits left`;
  return {
    feedId: "openrouter",
    windows: { week: { used: cap - remaining, balance: remaining, code: "BAL" } },
    status: { state: "ok", detail: grants ? `${left}. Grants shown separately: $${grants.toFixed(2)}` : left },
  };
}
