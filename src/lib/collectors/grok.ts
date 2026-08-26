import { env, fetchJson, asArray, asRecord, num } from "@/lib/collectors/http";
import type { AdapterResult } from "@/lib/collectors/types";

function pad(n: number) {
  return String(n).padStart(2, "0");
}

function stamp(date: Date) {
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())} ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())}`;
}

function sumSeries(json: unknown) {
  const series = asArray(asRecord(json)?.timeSeries);
  let total = 0;
  for (const row of series) {
    for (const point of asArray(asRecord(row)?.dataPoints)) {
      const values = asArray(asRecord(point)?.values);
      total += num(values[0]) ?? 0;
    }
  }
  return total;
}

function remainingFromLedger(json: unknown) {
  const total = asRecord(asRecord(json)?.total);
  const cents = num(total?.val);
  if (cents === null) return null;
  return Math.abs(cents) / 100;
}

async function usageSum(teamId: string, key: string, unit: string, start: Date, end: Date) {
  const { json } = await fetchJson(`https://management-api.x.ai/v1/billing/teams/${teamId}/usage`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      analyticsRequest: {
        timeRange: {
          startTime: stamp(start),
          endTime: stamp(end),
          timezone: "Etc/GMT",
        },
        timeUnit: unit,
        values: [{ name: "usd", aggregation: "AGGREGATION_SUM" }],
        groupBy: [],
        filters: [],
      },
    }),
  });
  return sumSeries(json);
}

export async function collectGrok(): Promise<AdapterResult> {
  const key = env("XAI_MANAGEMENT_KEY");
  const teamId = env("XAI_TEAM_ID");
  if (!key || !teamId) {
    return { status: { state: "skipped", detail: "Set XAI_MANAGEMENT_KEY and XAI_TEAM_ID." } };
  }

  const now = new Date();
  const hourAgo = new Date(now.getTime() - 60 * 60 * 1000);
  const dayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const weekAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  const headers = { Authorization: `Bearer ${key}` };
  const hour = await usageSum(teamId, key, "TIME_UNIT_HOUR", hourAgo, now).catch(() => 0);
  const day = await usageSum(teamId, key, "TIME_UNIT_DAY", dayStart, now).catch(() => 0);
  const week = await usageSum(teamId, key, "TIME_UNIT_DAY", weekAgo, now).catch(() => 0);
  const balanceJson = await fetchJson(`https://management-api.x.ai/v1/billing/teams/${teamId}/prepaid/balance`, {
    headers,
  }).catch(() => null);

  const remaining = balanceJson ? remainingFromLedger(balanceJson.json) : null;
  if (!balanceJson && hour === 0 && day === 0 && week === 0) {
    return { status: { state: "error", detail: "xAI usage and prepaid balance both failed." } };
  }

  if (hour === 0 && day === 0 && week === 0 && remaining !== null) {
    const { readStore } = await import("@/lib/store");
    const store = await readStore();
    const limits = store.feeds.find((feed) => feed.id === "grok")?.limits ?? { hour: 5, day: 20, week: 80 };
    const spent = (cap: number) => Math.max(0, cap - remaining);
    return {
      feedId: "grok",
      windows: {
        hour: { used: spent(limits.hour) },
        day: { used: spent(limits.day) },
        week: { used: spent(limits.week) },
      },
      status: { state: "ok", detail: `$${remaining.toFixed(2)} prepaid left` },
    };
  }

  const detail =
    remaining === null
      ? `$${day.toFixed(2)} today`
      : `$${day.toFixed(2)} today · $${remaining.toFixed(2)} prepaid left`;

  return {
    feedId: "grok",
    windows: {
      hour: { used: hour, resetAt: now.getTime() + 60 * 60 * 1000 },
      day: { used: day, resetAt: dayStart.getTime() + 24 * 60 * 60 * 1000 },
      week: { used: week, resetAt: now.getTime() + 7 * 24 * 60 * 60 * 1000 },
    },
    status: { state: "ok", detail },
  };
}
