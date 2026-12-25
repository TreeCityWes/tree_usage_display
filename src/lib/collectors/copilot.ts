import { asRecord, cred, fetchJson, num, withAdvice } from "@/lib/collectors/http";
import type { AdapterResult } from "@/lib/collectors/types";

/**
 * GitHub Copilot use this month, in dollars. Published API:
 * https://docs.github.com/en/rest/billing/usage#get-billing-ai-credit-usage-report-for-a-user
 *
 *   GET https://api.github.com/users/{username}/settings/billing/ai_credit/usage?year=2026&month=12
 *   200 { "timePeriod": { "year": 2026, "month": 12 }, "user": "monalisa",
 *         "usageItems": [ { "product": "Copilot AI Credits", "sku": "AI Credit", "model": "GPT-5",
 *                           "unitType": "ai-credits", "pricePerUnit": 0.01,
 *                           "grossQuantity": 100, "grossAmount": 1.0,       // everything used
 *                           "discountQuantity": 0, "discountAmount": 0.0,   // the part the plan covers
 *                           "netQuantity": 100, "netAmount": 1.0 } ] }      // the part billed on top
 *   400 / 403 / 404 / 500 / 503 { "message": "…", "documentation_url": "…" }
 *
 * The username comes from GET https://api.github.com/user (`login`).
 *
 * Copilot is billed in AI credits ($0.01 each) since June 1, 2026. Annual plans
 * bought earlier keep premium requests ($0.04 each) until they end; those are in
 * the same shape at …/billing/premium_request/usage, read only when the credit
 * report is empty.
 *
 * GitHub does not return the plan's allowance, so it is the feed's own budget:
 * $15 for Pro by default, $70 for Pro+, $200 for Max
 * (https://docs.github.com/en/copilot/concepts/billing-and-usage/individuals/billing).
 * The meter resets at 00:00 UTC on the 1st, for every plan. Seats an
 * organization pays for are not in these reports.
 */
const API = "https://api.github.com";

export type CopilotUsage = {
  /** Dollars used, whether the plan covered them or not. */
  gross: number;
  /** Dollars billed on top of the plan. */
  net: number;
  items: number;
};

/** Null when the reply is not a usage report, or a line has no amount to add up. */
export function parseCopilotUsage(json: unknown): CopilotUsage | null {
  const items = asRecord(json)?.usageItems;
  if (!Array.isArray(items)) return null;
  const out: CopilotUsage = { gross: 0, net: 0, items: items.length };
  for (const raw of items) {
    const item = asRecord(raw);
    const gross = num(item?.grossAmount);
    if (gross === null) return null;
    out.gross += gross;
    out.net += num(item?.netAmount) ?? 0;
  }
  return out;
}

export async function collectCopilot(now = Date.now()): Promise<AdapterResult> {
  const token = await cred("COPILOT_USAGE_TOKEN");
  if (!token) {
    return {
      status: { state: "skipped", code: "not-configured", detail: "Set COPILOT_USAGE_TOKEN (a GitHub token with the Plan permission, read-only)." },
    };
  }

  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2026-03-10",
    "User-Agent": "usage-monitor",
  };
  const expired = "GitHub did not accept this token. It may have expired: create a new one at github.com/settings/personal-access-tokens.";
  const noPlan = "GitHub will not show billing to this token. Give it the Plan account permission (read-only).";

  const who = await fetchJson(`${API}/user`, { headers }).catch(withAdvice({ 401: expired }));
  const login = asRecord(who.json)?.login;
  if (typeof login !== "string" || !login) {
    return { status: { state: "error", code: "format-changed", detail: "GitHub did not say whose token this is." } };
  }

  const date = new Date(now);
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth();
  const report = (kind: "ai_credit" | "premium_request") =>
    fetchJson(
      `${API}/users/${encodeURIComponent(login)}/settings/billing/${kind}/usage?year=${year}&month=${month + 1}`,
      { headers },
    ).then(({ json }) => parseCopilotUsage(json));

  let usage = await report("ai_credit").catch(withAdvice({ 401: expired, 403: noPlan, 404: noPlan }));
  if (!usage) {
    return { status: { state: "error", code: "format-changed", detail: "GitHub's Copilot report had no readable usageItems." } };
  }
  let legacy = false;
  if (usage.items === 0) {
    const requests = await report("premium_request").catch(() => null);
    if (requests && requests.items > 0) {
      usage = requests;
      legacy = true;
    }
  }

  const detail =
    usage.items === 0
      ? "Nothing used yet this month. Seats an organization pays for are not reported here."
      : [
          `$${usage.gross.toFixed(2)} of ${legacy ? "premium requests" : "AI credits"} used this month`,
          ...(usage.net > 0 ? [`$${usage.net.toFixed(2)} billed on top of the plan`] : []),
        ].join(" · ");
  return {
    feedId: "copilot",
    windows: { week: { used: usage.gross, resetAt: Date.UTC(year, month + 1, 1), code: "M" } },
    status: { state: "ok", detail },
  };
}
