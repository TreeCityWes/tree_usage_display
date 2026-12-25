import { notifyAlerts } from "@/lib/alerts";
import { collectAnthropic } from "@/lib/collectors/anthropic";
import { collectAntigravity, collectAntigravityPartner } from "@/lib/collectors/antigravity";
import { collectClaude, collectClaudeFable } from "@/lib/collectors/claude";
import { collectCodex } from "@/lib/collectors/codex";
import { collectCopilot } from "@/lib/collectors/copilot";
import { collectCursor } from "@/lib/collectors/cursor";
import { collectDeepSeek } from "@/lib/collectors/deepseek";
import { collectElevenLabs } from "@/lib/collectors/elevenlabs";
import { collectGrok } from "@/lib/collectors/grok";
import { collectGrokSub } from "@/lib/collectors/grok-sub";
import { CollectorError, sanitizeError } from "@/lib/collectors/http";
import { collectKimi, collectKimiApi } from "@/lib/collectors/kimi";
import { collectOllama } from "@/lib/collectors/ollama";
import { collectOpenAI } from "@/lib/collectors/openai";
import { collectOpencode } from "@/lib/collectors/opencode";
import { collectOpenRouter } from "@/lib/collectors/openrouter";
import type { AdapterResult } from "@/lib/collectors/types";
import { collectZai } from "@/lib/collectors/zai";
import { recordHistory } from "@/lib/history";
import { applyCollectorWindows, isEnabledFeed } from "@/lib/quotas";
import { readStore, writeStore } from "@/lib/store";
import type { CollectorProviderStatus, CollectorStatus, FeedSource, Store } from "@/lib/types";

export const COLLECT_STALE_MS = 3 * 60 * 1000;

const PROVIDERS: { id: FeedSource; label: string; run: () => Promise<AdapterResult> }[] = [
  { id: "openai", label: "OpenAI", run: collectOpenAI },
  { id: "anthropic", label: "Claude API", run: collectAnthropic },
  { id: "claude", label: "Claude", run: collectClaude },
  { id: "claude-fable", label: "Claude Fable", run: collectClaudeFable },
  { id: "codex", label: "Codex", run: collectCodex },
  { id: "opencode", label: "OpenCode Go", run: collectOpencode },
  { id: "kimi", label: "Kimi Code", run: collectKimi },
  { id: "kimi-api", label: "Kimi API", run: collectKimiApi },
  { id: "zai", label: "Z.ai", run: collectZai },
  { id: "cursor", label: "Cursor", run: collectCursor },
  { id: "grok", label: "Grok", run: collectGrok },
  { id: "grok-sub", label: "SuperGrok", run: collectGrokSub },
  { id: "antigravity", label: "Antigravity Gemini", run: collectAntigravity },
  { id: "antigravity-3p", label: "Antigravity partner models", run: collectAntigravityPartner },
  { id: "ollama", label: "Ollama Cloud", run: collectOllama },
  { id: "elevenlabs", label: "ElevenLabs", run: collectElevenLabs },
  { id: "copilot", label: "GitHub Copilot", run: () => collectCopilot() },
  { id: "openrouter", label: "OpenRouter", run: collectOpenRouter },
  { id: "deepseek", label: "DeepSeek", run: collectDeepSeek },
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

/** A feed switched off at /config must not talk to its vendor at all. */
function disabledSources(store: Store): Set<FeedSource> {
  return new Set(
    store.feeds.flatMap((feed) =>
      feed.source && !isEnabledFeed(feed) ? [feed.source] : [],
    ),
  );
}

async function collectAll(): Promise<CollectorStatus> {
  const store = await readStore();
  // Checked again here so a collect queued just before demo was switched on stays quiet too.
  if (store.demo) {
    lastStatus = demoPausedStatus();
    return lastStatus;
  }
  const disabled = disabledSources(store);
  const settled = await Promise.all(
    PROVIDERS.map((entry) =>
      disabled.has(entry.id)
        ? Promise.resolve({
            status: {
              id: entry.id,
              label: entry.label,
              state: "skipped" as const,
              detail: "Feed disabled in /config.",
            },
            result: null,
          })
        : safeRun(entry),
    ),
  );
  const patches = settled.flatMap(({ result }) =>
    result?.windows && result.feedId ? [{ feedId: result.feedId, windows: result.windows }] : [],
  );
  const okNow = settled.flatMap((item) => (item.status.state === "ok" ? [item.status.id] : []));
  const now = Date.now();

  const written = await writeStore((store) => {
    const patched = patches.reduce(
      (next, patch) => applyCollectorWindows(next, patch.feedId, patch.windows, now),
      store,
    );
    const log = patched.collectors;
    return {
      ...patched,
      collectors: {
        firstRunAt: log?.firstRunAt ?? now,
        lastRunAt: now,
        okAt: { ...log?.okAt, ...Object.fromEntries(okNow.map((id) => [id, now])) },
      },
    };
  });

  // Demo was switched on while the vendors were answering: the readings are kept, but no alert
  // goes out and the status reads paused, as it will on every poll from here.
  if (written.demo) {
    lastStatus = demoPausedStatus();
    return lastStatus;
  }

  // The feeds just read, plus manual ones, so their history shows the rollover to zero too.
  const read = new Set<string>(patches.map((patch) => patch.feedId));
  await recordHistory(written, now, (feed) => !feed.source || feed.source === "manual" || read.has(feed.source));

  // Never let a webhook (or a store hiccup) turn a finished collect into a failed request.
  try {
    await notifyAlerts(now);
  } catch {
    // Intentionally ignored.
  }

  lastStatus = {
    lastAt: Date.now(),
    staleAfterMs: COLLECT_STALE_MS,
    providers: settled.map((item) => item.status),
  };
  return lastStatus;
}

export const DEMO_PAUSED_DETAIL = "Demo mode is on: collectors are paused.";

/**
 * Demo mode shows synthetic data, so it must not call any vendor (or fire alerts) behind it.
 * lastAt stays null, so the first poll after demo is switched off collects straight away.
 */
function demoPausedStatus(): CollectorStatus {
  return {
    lastAt: null,
    staleAfterMs: COLLECT_STALE_MS,
    providers: PROVIDERS.map((p) => ({
      id: p.id,
      label: p.label,
      state: "skipped",
      detail: DEMO_PAUSED_DETAIL,
    })),
  };
}

export async function maybeCollect(opts?: { force?: boolean; wait?: boolean }): Promise<CollectorStatus> {
  if ((await readStore()).demo) {
    lastStatus = demoPausedStatus();
    return lastStatus;
  }
  const fresh = lastStatus.lastAt !== null && Date.now() - lastStatus.lastAt < COLLECT_STALE_MS;
  if (!opts?.force && fresh) return lastStatus;
  if (inFlight) return opts?.wait === false ? lastStatus : inFlight;
  inFlight = collectAll().finally(() => {
    inFlight = null;
  });
  if (opts?.wait === false && lastStatus.lastAt !== null) return lastStatus;
  return inFlight;
}
