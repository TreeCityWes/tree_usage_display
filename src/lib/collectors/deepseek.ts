import { asArray, asRecord, cred, fetchJson, num, withAdvice } from "@/lib/collectors/http";
import type { AdapterResult } from "@/lib/collectors/types";
import { readStore } from "@/lib/store";

/**
 * DeepSeek prepaid balance. Published API:
 * https://api-docs.deepseek.com/api/get-user-balance
 *
 *   GET https://api.deepseek.com/user/balance     Authorization: Bearer <key>
 *   200 { "is_available": true,
 *         "balance_infos": [ { "currency": "CNY",            // "CNY" | "USD"
 *                              "total_balance": "110.00",    // granted + topped up, as strings
 *                              "granted_balance": "10.00",
 *                              "topped_up_balance": "100.00" } ] }
 *
 * `is_available` is whether the balance is enough for API calls. Error statuses
 * (https://api-docs.deepseek.com/quick_start/error_codes): 401 wrong key,
 * 402 out of balance, 429 too fast. Their bodies are not documented.
 *
 * Every screen writes a balance with a dollar sign, so a yuan balance is
 * reported in the status text and never drawn as dollars or converted.
 */
const BALANCE_URL = "https://api.deepseek.com/user/balance";

export type DeepSeekBalance = { usd: number | null; cny: number | null; available: boolean };

export function parseDeepSeekBalance(json: unknown): DeepSeekBalance | null {
  const root = asRecord(json);
  const of = (currency: string) => {
    const entry = asArray(root?.balance_infos).map(asRecord).find((item) => item?.currency === currency);
    return num(entry?.total_balance);
  };
  const usd = of("USD");
  const cny = of("CNY");
  if (usd === null && cny === null) return null;
  return { usd, cny, available: root?.is_available !== false };
}

export async function collectDeepSeek(): Promise<AdapterResult> {
  const key = await cred("DEEPSEEK_API_KEY");
  if (!key) {
    return { status: { state: "skipped", code: "not-configured", detail: "Set DEEPSEEK_API_KEY (a key from platform.deepseek.com/api_keys)." } };
  }

  const { json } = await fetchJson(BALANCE_URL, { headers: { Authorization: `Bearer ${key}` } }).catch(
    withAdvice({ 401: "DeepSeek did not accept this key. Create a new one at platform.deepseek.com/api_keys." }),
  );
  const balance = parseDeepSeekBalance(json);
  if (!balance) {
    return { status: { state: "error", code: "format-changed", detail: "DeepSeek's reply had no USD or CNY balance." } };
  }

  const { usd, cny, available } = balance;
  // An empty dollar wallet beside a funded yuan one is not "out of money".
  if (usd === null || (usd === 0 && cny !== null && cny > 0)) {
    return {
      status: { state: "error", code: "no-plan", title: "This DeepSeek account holds yuan, not dollars", detail: `This account holds yuan (¥${(cny ?? 0).toFixed(2)} left). The screens can only show US dollars.` },
    };
  }

  const store = await readStore();
  // The week "limit" doubles as the balance reference: bar fill = how far below it you've drained.
  const cap = store.feeds.find((feed) => feed.source === "deepseek")?.limits.week ?? 20;
  const left = usd < 0 ? `-$${Math.abs(usd).toFixed(2)}, overdrawn` : `$${usd.toFixed(2)} left`;
  return {
    feedId: "deepseek",
    windows: { week: { used: cap - usd, balance: usd, code: "BAL" } },
    status: { state: "ok", detail: available ? left : `${left}. Too low for API calls: top up at platform.deepseek.com` },
  };
}
