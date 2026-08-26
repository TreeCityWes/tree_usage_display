import { env, fetchJson, asRecord, num } from "@/lib/collectors/http";
import type { AdapterResult } from "@/lib/collectors/types";
import { readStore } from "@/lib/store";

export async function collectKimi(): Promise<AdapterResult> {
  const key = env("MOONSHOT_API_KEY") || env("KIMI_API_KEY");
  if (!key) {
    return { status: { state: "skipped", detail: "Set MOONSHOT_API_KEY." } };
  }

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
    status: { state: "ok", detail: `$${available.toFixed(2)} remaining` },
  };
}
