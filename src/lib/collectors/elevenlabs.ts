import { asRecord, cred, fetchJson, num, withAdvice } from "@/lib/collectors/http";
import type { AdapterResult, CollectorWindows } from "@/lib/collectors/types";

/**
 * ElevenLabs plan credits (the API still calls them characters). Published API:
 * https://elevenlabs.io/docs/api-reference/user/subscription/get
 *
 *   GET https://api.elevenlabs.io/v1/user/subscription     xi-api-key: <key>
 *   200 { "tier": "starter", "status": "active",
 *         "character_count": 1000, "character_limit": 10000,
 *         "max_credit_limit_extension": 10000,              // or "unlimited"; 0 = no overage
 *         "next_character_count_reset_unix"?: 1738356858,   // seconds, or null
 *         "character_refresh_period"?: "monthly_period",    // or "3_month_period",
 *                                                           // "6_month_period", "annual_period", null
 *         ... voice slots, invoices }
 *   errors { "detail": { "type": "authentication_error", "code": "…", "message": "…",
 *                        "status": "…", "request_id": "…" } }
 *   (https://elevenlabs.io/docs/eleven-api/resources/errors: 401 bad key, 403 no permission)
 *
 * The percent is of the credits the plan includes. With usage-based billing on,
 * it can pass 100. The key can be limited to endpoints; it needs User read access.
 */
const SUBSCRIPTION_URL = "https://api.elevenlabs.io/v1/user/subscription";

/** How often the credits refill, as a window code. Anything unstated is a month, the shortest period the API lists. */
const PERIOD_CODE: Record<string, string> = {
  monthly_period: "M",
  "3_month_period": "3M",
  "6_month_period": "6M",
  annual_period: "1Y",
};

export type ElevenLabsQuota = { windows: CollectorWindows; detail: string };

/** Null when the reply has no quota; empty windows when the plan includes no credits to measure against. */
export function parseElevenLabsSubscription(json: unknown): ElevenLabsQuota | null {
  const root = asRecord(json);
  const count = num(root?.character_count);
  const limit = num(root?.character_limit);
  if (!root || count === null || limit === null) return null;
  const tier = typeof root.tier === "string" && root.tier ? root.tier.replace(/_/g, " ") : "plan";
  if (limit <= 0) return { windows: {}, detail: `The ${tier} plan includes no credits, so there is nothing to measure.` };

  const reset = num(root.next_character_count_reset_unix);
  const period = typeof root.character_refresh_period === "string" ? root.character_refresh_period : "";
  const extension = root.max_credit_limit_extension;
  const overage = extension === "unlimited" || (num(extension) ?? 0) > 0;
  return {
    windows: {
      week: {
        used: (count / limit) * 100,
        resetAt: reset !== null && reset > 0 ? reset * 1000 : undefined,
        code: PERIOD_CODE[period] ?? "M",
      },
    },
    detail: [
      `${count.toLocaleString("en-US")} of ${limit.toLocaleString("en-US")} credits used (${tier})`,
      ...(root.status === "past_due" ? ["payment is past due"] : []),
      ...(overage && count > limit ? ["extra use is billed"] : []),
    ].join(" · "),
  };
}

export async function collectElevenLabs(): Promise<AdapterResult> {
  const key = await cred("ELEVENLABS_API_KEY");
  if (!key) {
    return { status: { state: "skipped", code: "not-configured", detail: "Set ELEVENLABS_API_KEY (a key from elevenlabs.io/app/developers/api-keys)." } };
  }

  const refused =
    "ElevenLabs refused this key. Check that it is current, has read access to User, and allows this server's IP address.";
  const { json } = await fetchJson(SUBSCRIPTION_URL, { headers: { "xi-api-key": key } }).catch(
    withAdvice({ 401: refused, 403: refused }),
  );
  const quota = parseElevenLabsSubscription(json);
  if (!quota) {
    return { status: { state: "error", code: "format-changed", detail: "ElevenLabs' reply had no character_count and character_limit." } };
  }
  if (!quota.windows.week) return { status: { state: "skipped", code: "no-plan", title: "This ElevenLabs plan includes no credits to measure", detail: quota.detail } };
  return { feedId: "elevenlabs", windows: quota.windows, status: { state: "ok", detail: quota.detail } };
}
