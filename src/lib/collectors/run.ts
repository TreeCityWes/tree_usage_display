import { collectClaude } from "@/lib/collectors/claude";
import { collectGrok } from "@/lib/collectors/grok";
import { CollectorError, sanitizeError } from "@/lib/collectors/http";
import { collectKimi } from "@/lib/collectors/kimi";
import { collectOpenAI } from "@/lib/collectors/openai";
import type { AdapterResult } from "@/lib/collectors/types";
import { collectZai } from "@/lib/collectors/zai";
import { applyCollectorWindows } from "@/lib/quotas";
import { writeStore } from "@/lib/store";
import type { CollectorProviderStatus, CollectorStatus, FeedSource } from "@/lib/types";

export const COLLECT_STALE_MS = 3 * 60 * 1000;

const PROVIDERS: { id: FeedSource; label: string; run: () => Promise<AdapterResult> }[] = [
  { id: "openai", label: "OpenAI", run: collectOpenAI },
  { id: "claude", label: "Claude", run: collectClaude },
  { id: "kimi", label: "Kimi", run: collectKimi },
  { id: "zai", label: "Z.ai", run: collectZai },
  { id: "grok", label: "Grok", run: collectGrok },
];

let lastStatus: CollectorStatus = {
  lastAt: null,
  staleAfterMs: COLLECT_STALE_MS,
  providers: PROVIDERS.map((p) => ({
    id: p.id,
    label: p.label,
    state: "skipped",
    detail: "Not collected yet.",
  })),
};
let inFlight: Promise<CollectorStatus> | null = null;

export function getCollectorStatus(): CollectorStatus {
  return lastStatus;
}

async function safeRun(entry: (typeof PROVIDERS)[number]): Promise<{
  status: CollectorProviderStatus;
  result: AdapterResult | null;
}> {
  try {
    const result = await entry.run();
    return { status: { id: entry.id, label: entry.label, ...result.status }, result };
  } catch (err) {
    const detail =
      err instanceof CollectorError
        ? err.message
        : sanitizeError(err instanceof Error ? err.message : "Collector failed");
    return { status: { id: entry.id, label: entry.label, state: "error", detail }, result: null };
  }
}

async function collectAll(): Promise<CollectorStatus> {
  const settled = await Promise.all(PROVIDERS.map(safeRun));
  const patches = settled.flatMap(({ result }) =>
    result?.windows && result.feedId ? [{ feedId: result.feedId, windows: result.windows }] : [],
  );

  if (patches.length > 0) {
    await writeStore((store) => {
      const now = Date.now();
      return patches.reduce(
        (next, patch) => applyCollectorWindows(next, patch.feedId, patch.windows, now),
        store,
      );
    });
  }

  lastStatus = {
    lastAt: Date.now(),
    staleAfterMs: COLLECT_STALE_MS,
    providers: settled.map((item) => item.status),
  };
  return lastStatus;
}

export async function maybeCollect(opts?: { force?: boolean; wait?: boolean }): Promise<CollectorStatus> {
  const fresh = lastStatus.lastAt !== null && Date.now() - lastStatus.lastAt < COLLECT_STALE_MS;
  if (!opts?.force && fresh) return lastStatus;
  if (inFlight) return opts?.wait === false ? lastStatus : inFlight;
  inFlight = collectAll().finally(() => {
    inFlight = null;
  });
  if (opts?.wait === false && lastStatus.lastAt !== null) return lastStatus;
  return inFlight;
}
