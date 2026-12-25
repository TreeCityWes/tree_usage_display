import { fetchJson, cred, asArray, asRecord, num } from "@/lib/collectors/http";
import type { AdapterResult } from "@/lib/collectors/types";

function bucketSum(json: unknown, startSec: number) {
  const root = asRecord(json);
  const buckets = asArray(root?.data);
  let total = 0;
  for (const raw of buckets) {
    const bucket = asRecord(raw);
    const bucketStart = num(bucket?.start_time);
    if (bucketStart !== null && bucketStart < startSec) continue;
    for (const result of asArray(bucket?.results)) {
      const amount = asRecord(asRecord(result)?.amount);
      total += num(amount?.value) ?? 0;
    }
  }
  return total;
}

export async function collectOpenAI(): Promise<AdapterResult> {
  const key = await cred("OPENAI_ADMIN_KEY");
  if (!key) {
    return { status: { state: "skipped", code: "not-configured", detail: "Set OPENAI_ADMIN_KEY (Admin key, not a sk- inference key)." } };
  }

  // API billing has no public balance endpoint, so the one honest number is
  // month-to-date org spend (the same period the invoice covers).
  const now = new Date();
  const monthStart = Math.floor(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1) / 1000);
  const nextMonth = Math.floor(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1) / 1000);
  const params = new URLSearchParams({
    start_time: String(monthStart),
    bucket_width: "1d",
    limit: "31",
  });
  const headers: Record<string, string> = { Authorization: `Bearer ${key}` };
  const org = await cred("OPENAI_ORG_ID");
  if (org) headers["OpenAI-Organization"] = org;

  const { json } = await fetchJson(`https://api.openai.com/v1/organization/costs?${params}`, { headers });
  if (!Array.isArray(asRecord(json)?.data)) {
    return { status: { state: "error", code: "format-changed", detail: "OpenAI costs payload had no daily buckets." } };
  }
  const month = bucketSum(json, monthStart);

  return {
    feedId: "openai",
    windows: {
      week: { used: month, resetAt: nextMonth * 1000, code: "M" },
    },
    status: {
      state: "ok",
      detail: `API org $${month.toFixed(2)} this month — not ChatGPT Plus/Codex`,
    },
  };
}
