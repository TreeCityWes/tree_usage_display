"use client";

import { useEffect, useMemo, useState } from "react";
import { HealthNotice } from "@/components/health";
import { ChartKey, HistoryChart, type ChartRow } from "@/components/insights/history-chart";
import { historyLine, HOUR } from "@/components/insights/usage-stats";
import { Button, ButtonLink, Dialog, EmptyState, IconButton, Meter, Segmented, Skeleton } from "@/components/ui";
import { needsAttention } from "@/lib/collectors/health";
import { FEEDS_HREF, feedSettingsHref } from "@/lib/feed-link";
import { dailyBudget, dailyBudgetText, aroundWords, runOutKind, whenWords, windowTone, type WindowOutlook } from "@/lib/insights";
import type { CollectorStatus, FeedSnapshot, HistoryFeed, HistoryPayload, WindowKey } from "@/lib/types";
import type { ChartPoint } from "@/lib/ui-chart";
import { cn } from "@/lib/utils";
import { FeedState } from "./feed-card";
import { countdown, freshness, mainWindow, windowText, type Entry } from "./glance";
import type { Checks } from "./use-checks";

const RANGES = [{ value: "1", label: "24 hours" }, { value: "7", label: "7 days" }, { value: "30", label: "30 days" }] as const;
type Range = (typeof RANGES)[number]["value"];

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

type Loaded = { key: string; history?: HistoryPayload; error?: string };

function useFeedHistory(feedId: string, days: Range) {
  const key = `${feedId}:${days}`;
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [again, setAgain] = useState(0);
  useEffect(() => {
    const abort = new AbortController();
    void (async () => {
      try {
        const res = await fetch(`/api/history?days=${days}&detail=full&feed=${encodeURIComponent(feedId)}`, { cache: "no-store", signal: abort.signal });
        const body = (await res.json().catch(() => null)) as (HistoryPayload & { error?: string }) | null;
        if (!res.ok || !body) throw new Error(body?.error ?? `The server answered with an error (${res.status}).`);
        setLoaded({ key, history: body });
      } catch (error) {
        if (!abort.signal.aborted) setLoaded({ key, error: error instanceof TypeError ? "The server did not answer." : (error as Error).message });
      }
    })();
    return () => abort.abort();
  }, [key, feedId, days, again]);
  return { loaded, loading: loaded?.key !== key, retry: () => { setLoaded(null); setAgain((n) => n + 1); } };
}

/** One limit as the history chart draws it: what was read, and where it is heading. */
function chartRow(feed: FeedSnapshot, recorded: HistoryFeed, key: WindowKey, outlook: WindowOutlook | undefined, now: number): ChartRow | null {
  const window = recorded.windows.find((w) => w.key === key);
  if (!window || window.points.length === 0) return null;
  const line = historyLine(window);
  let forecast: ChartPoint[] = [];
  let forecastEnd: string | undefined;
  if (outlook && outlook.pct !== null && outlook.projected !== null && outlook.resetAt !== null && line.mode === "readings") {
    const out = outlook.runsOutAt;
    forecast = [{ t: now, v: outlook.pct }, out === null ? { t: outlook.resetAt, v: outlook.projected } : { t: out, v: 100 }];
    forecastEnd = out === null ? `about ${Math.round(outlook.projected)}% at the reset` : `${runOutKind(outlook) === "rough" ? "may run out" : "runs out"} ${aroundWords(out, now)}`;
  }
  const last = window.points[window.points.length - 1];
  return {
    id: feed.id, label: feed.label, name: outlook?.name ?? "", color: feed.color, line, warnAt: feed.warnAt ?? 70, critAt: feed.critAt ?? 90, forecast, forecastEnd,
    latest: `${Math.round(last[1])}% ${now - last[0] < 0.5 * HOUR ? "now" : "at the last reading"}`,
  };
}

function FeedChart({ feed, windows, now }: { feed: FeedSnapshot; windows: WindowOutlook[]; now: number }) {
  const main = mainWindow(feed);
  const [key, setKey] = useState<WindowKey>(main?.key ?? "week");
  // Long enough to see the current period and a few before it.
  const [range, setRange] = useState<Range>(main?.code === "M" ? "30" : main?.code === "H" || main?.code === "5H" ? "1" : "7");
  const { loaded, loading, retry } = useFeedHistory(feed.id, range);
  const history = loaded?.history;
  const recorded = history?.feeds.find((f) => f.id === feed.id);
  const outlook = windows.find((w) => w.key === key);
  const row = useMemo(() => (recorded ? chartRow(feed, recorded, key, outlook, now) : null), [recorded, feed, key, outlook, now]);

  const first = row?.line.readings[0]?.[0] ?? now;
  // A new install has nothing to draw for most of a long range, so start where the readings do.
  const from = history && first - history.from > (history.to - history.from) * 0.05 ? first : (history?.from ?? now);
  const ahead = Math.max(0, (row?.forecast[1]?.t ?? now) - now);
  return (
    <section aria-label="History">
      <div className="mb-3 flex flex-wrap gap-3">
        <Segmented label="Range" hideLabel options={RANGES} value={range} onValueChange={setRange} />
        {windows.length > 1 && (
          <Segmented label="Limit" hideLabel options={windows.map((w) => ({ value: w.key, label: capital(w.name.replace(/ limit$/, "")) }))} value={key} onValueChange={setKey} />
        )}
      </div>
      <div className="min-h-72">
        {loaded?.error && !loading ? (
          <EmptyState icon="warn" title="The history could not be loaded" action={<Button icon="refresh" onClick={retry}>Try again</Button>}>{loaded.error}</EmptyState>
        ) : !history ? (
          <div aria-busy="true"><Skeleton className="h-64 w-full" /></div>
        ) : row === null ? (
          <EmptyState icon="chart" title="No history yet">A reading is saved every ten minutes. The chart starts with the first one.</EmptyState>
        ) : (
          <div aria-busy={loading} className={cn("transition-opacity", loading && "opacity-50")}>
            <HistoryChart rows={[row]} from={from} now={now} to={now + Math.min(ahead, Math.max(HOUR, now - from) * 0.5)} />
            <ChartKey forecast={row.forecast.length > 0} resets={row.line.resets.length > 0} />
          </div>
        )}
      </div>
    </section>
  );
}

/** Used, of how much, how far through, and when it starts over. */
function Limit({ feed, w, now, live }: { live: boolean; feed: FeedSnapshot; w: WindowOutlook; now: number }) {
  const window = feed.windows[w.key];
  const budget = live ? dailyBudget(feed, window, now) : null;
  const dollars = feed.unit === "usd" || w.code === "BAL";
  const facts = [
    ...(dollars ? [windowText(feed, window)] : feed.unit !== "%" ? [`${Math.round(window.used).toLocaleString()} of ${window.limit.toLocaleString()} ${feed.unit}`] : []),
    ...(w.elapsed === null ? [] : [`${Math.round(w.elapsed * 100)}% of the time gone`]),
    ...(w.resetAt !== null && w.resetAt > now ? [`resets ${whenWords(w.resetAt, now)}, in ${countdown(w.resetAt - now)}`] : window.idle ? ["starts with your next use"] : []),
  ];
  const quiet = feed.stale || feed.ghost || window.idle;
  return (
    <li>
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-base font-medium text-text">{capital(w.name)}</span>
        <span className={cn("t-num text-2xl leading-tight", quiet ? "text-dim" : { ok: "text-text", warn: "text-warn", crit: "text-crit" }[windowTone(window, w)])}>{window.idle ? "Idle" : `${Math.round(window.pct)}%`}</span>
      </div>
      <Meter label={`${feed.label}, ${w.name}`} value={window.pct} warnAt={feed.warnAt} critAt={feed.critAt} level={windowTone(window, w)} muted={quiet} marker={w.elapsed === null ? undefined : w.elapsed * 100} className="mt-1" />
      {budget && <p className="t-num mt-1 text-sm text-text">{dailyBudgetText(budget)}</p>}
      {facts.length > 0 && <p className="text-[0.8125rem] text-dim">{capital(facts.join(", "))}</p>}
    </li>
  );
}

type Props = {
  /** The feed in the URL; null keeps the dialog closed. */
  feedId: string | null;
  list: Entry[];
  collectors: CollectorStatus | undefined;
  checks: Checks;
  now: number;
  demo: boolean;
  down: boolean;
  onStep: (by: 1 | -1) => void;
  onClose: () => void;
};

export function FeedDetail({ feedId, list, collectors, checks, now, demo, down, onStep, onClose }: Props) {
  const entry = list.find((e) => e.feed.id === feedId);
  if (!entry) {
    return (
      <Dialog open={feedId !== null} onClose={onClose} title="This feed is not on the dashboard" footer={<ButtonLink href={FEEDS_HREF}>Open feed settings</ButtonLink>}>
        <p>It may have been removed, renamed or switched off.</p>
      </Dialog>
    );
  }
  const { feed, outlook } = entry;
  const provider = demo ? undefined : collectors?.providers.find((p) => p.id === feed.source);
  const busy = provider !== undefined && checks.running.has(provider.id);
  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      title={feed.label}
      footer={
        <>
          {list.length > 1 && (
            <div className="mr-auto flex">
              <IconButton icon="chevron-left" label="Previous feed" onClick={() => onStep(-1)} />
              <IconButton icon="chevron-right" label="Next feed" onClick={() => onStep(1)} />
            </div>
          )}
          <ButtonLink href="/insights" icon="chart" variant="quiet" className="max-sm:hidden">Insights</ButtonLink>
          <ButtonLink href={demo ? FEEDS_HREF : feedSettingsHref(feed.id)} icon="sliders">Feed settings</ButtonLink>
        </>
      }
    >
      <div key={feed.id} className="flex flex-col gap-6">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <FeedState entry={entry} now={now} />
            <span className="text-[0.8125rem] text-dim">{demo ? "Made-up numbers" : freshness(feed, now)}</span>
          </div>
          <p className="mt-2 text-lg leading-snug text-pretty text-text">{outlook.sentence}</p>
          {outlook.binding?.confidence === "low" && outlook.binding.basis === "recent" && (
            <p className="mt-1 text-sm text-dim">A rough estimate: it rests on the last half hour.</p>
          )}
        </div>
        {provider && needsAttention(provider, now) && collectors && (
          <HealthNotice collectors={{ ...collectors, providers: [provider] }} now={now} onCheck={checks.checkOne} checking={busy ? provider.id : null} />
        )}
        {outlook.windows.length > 0 && (
          <ul className="grid gap-x-8 gap-y-5 sm:grid-cols-2">
            {outlook.windows.map((w) => <Limit live={!demo && !down} key={w.key} feed={feed} w={w} now={now} />)}
          </ul>
        )}
        {demo ? <p className="text-dim">There is no history in demo mode.</p> : <FeedChart feed={feed} windows={outlook.windows} now={now} />}
        {provider && !needsAttention(provider, now) && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
            <p className="min-w-0 flex-1 text-sm text-dim">{provider.title}.{provider.code === "ok" && provider.detail ? ` It answered: ${provider.detail}` : ""}</p>
            <Button size="sm" icon="refresh" busy={busy} onClick={() => checks.checkOne(provider.id)}>{busy ? "Checking" : "Check now"}</Button>
          </div>
        )}
      </div>
    </Dialog>
  );
}
