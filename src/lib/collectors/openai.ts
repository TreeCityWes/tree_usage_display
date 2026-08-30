import { fetchJson, env, asArray, asRecord, num } from "@/lib/collectors/http";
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
  const key = env("OPENAI_ADMIN_KEY");
  if (!key) {
    return { status: { state: "skipped", detail: "Set OPENAI_ADMIN_KEY (Admin key, not a sk- inference key)." } };
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const weekAgo = nowSec - 8 * 24 * 60 * 60;
  const dayStart = Math.floor(new Date().setHours(0, 0, 0, 0) / 1000);
  const params = new URLSearchParams({
    start_time: String(weekAgo),
    bucket_width: "1d",
    limit: "8",
  });
  const headers: Record<string, string> = { Authorization: `Bearer ${key}` };
  const org = env("OPENAI_ORG_ID");
  if (org) headers["OpenAI-Organization"] = org;

  const { json } = await fetchJson(`https://api.openai.com/v1/organization/costs?${params}`, { headers });
  const day = bucketSum(json, dayStart);
  const week = bucketSum(json, weekAgo);
  const nextDay = dayStart + 24 * 60 * 60;
  const nextWeek = weekAgo + 7 * 24 * 60 * 60;

  return {
    feedId: "openai",
    windows: {
      day: { used: day, resetAt: nextDay * 1000 },
      week: { used: week, resetAt: nextWeek * 1000 },
    },
    status: {
      state: "ok",
      detail: `API org $${day.toFixed(2)} today / $${week.toFixed(2)} week — not ChatGPT Plus/Codex`,
    },
  };
}
