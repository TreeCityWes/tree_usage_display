"use client";

import { useState, type ReactNode } from "react";
import { useUiTheme } from "@/components/display-theme";
import { Badge, Button, Card, CardHeader, EmptyState, InfoTip, Meter, StatusPill, type StatusState } from "@/components/ui";
import {
  clockWords,
  dailyBudget,
  dailyBudgetText,
  limitName,
  feedOutlook,
  runOutKind,
  spareText,
  windowTone,
  type FeedOutlook,
  type OutlookLevel,
  type OutlookState,
  type Suggestion,
  type UpcomingReset,
  type WindowOutlook,
} from "@/lib/insights";
import { WINDOW_KEYS, type FeedSnapshot } from "@/lib/types";
import { cn } from "@/lib/utils";
import { DAY } from "./usage-stats";

export function DailyBudgets({ feeds, now }: { feeds: FeedSnapshot[]; now: number }) {
  const rows = feeds.flatMap((feed) => WINDOW_KEYS.flatMap((key) => {
    const window = feed.windows[key];
    const budget = dailyBudget(feed, window, now);
    return budget ? [{ feed, window, budget }] : [];
  }));
  if (!rows.length) return null;
  return (
    <Card>
      <CardHeader title="Today’s budget" description="Spread what’s left evenly until each reset. One point moves a meter from 40% to 41%. Targets update with each reading and use your local midnight." />
      <ul className="grid gap-x-10 lg:grid-cols-2">
        {rows.map(({ feed, window, budget }) => (
          <li key={feed.id + ":" + window.key} className="border-t border-line py-3">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3">
              <FeedName color={feed.color}>{feed.label}</FeedName>
              <span className="text-sm text-dim">{capital(limitName(window.code))} · {Math.round(window.pct)}% used</span>
            </div>
            <p className="t-num mt-1 text-sm text-text">{dailyBudgetText(budget)}</p>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-xs text-dim">Follow each limit separately. Shorter limits can still pause usage.</p>
    </Card>
  );
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

export const LEVEL_STATUS: Record<OutlookLevel, StatusState> = { ok: "ok", warn: "warn", crit: "crit", unknown: "stale" };

/** A feed's name with its colour. The name carries the identity; the colour only helps. */
export function FeedName({ color, children, className }: { color: string; children: ReactNode; className?: string }) {
  const { ink } = useUiTheme();
  return (
    <span className={cn("inline-flex min-w-0 items-center gap-2 text-text", className)}>
      <span aria-hidden="true" className="h-3.5 w-1 shrink-0 rounded-[1px]" style={{ background: ink(color, 3) }} />
      <span className="truncate">{children}</span>
    </span>
  );
}

/** Why a plan ranks low, in the same badge as everywhere else. `low` has next to nothing left, whatever its pace. */
function RankPill({ feed, now, low }: { feed: FeedSnapshot | undefined; now: number; low: boolean }) {
  const verdict = feed ? pill(feedOutlook(feed, now), now) : null;
  if (verdict?.state === "crit" || verdict?.state === "warn") return <StatusPill state={verdict.state}>{verdict.word}</StatusPill>;
  return low ? <StatusPill state="warn">Nearly out</StatusPill> : null;
}

export function UseNext({ list, feeds, now }: { list: Suggestion[]; feeds: FeedSnapshot[]; now: number }) {
  const color = (id: string) => feeds.find((f) => f.id === id)?.color ?? "";
  const ready = list.some((s) => s.status === "ready");
  const roomy = list.some((s) => s.status === "ready" && !s.tight);
  return (
    <Card>
      <CardHeader
        title="What to use next"
        description="Best first. The figure is how fast you can go: at 2×, twice an even pace still lasts until the reset."
        actions={
          <InfoTip label="About this ranking">
            Each plan is judged by its tightest limit. Plans without a fresh reading are left out, and so are API feeds, because you pay for those by use.
          </InfoTip>
        }
      />
      {list.length === 0 ? (
        <EmptyState icon="gauge" title="No plan to suggest yet">
          Suggestions appear as soon as a subscription reports a reading.
        </EmptyState>
      ) : (
        <>
          {!roomy && (
            <p className="mb-4 rounded-sm bg-soft-warn px-3 py-2 text-sm text-text">
              {ready ? "Every plan is being used faster than its limits allow for. These are the least tight." : "Nothing has room right now. The times below say when each plan is back."}
            </p>
          )}
          <ol className="flex flex-col">
            {list.map((s, i) => {
              const top = i === 0 && s.status === "ready";
              return (
                <li key={s.feedId} className={cn("flex items-start gap-3 border-line py-3 first:pt-0 last:pb-0", i > 0 && "border-t")}>
                  <span className={cn("t-num mt-px w-5 shrink-0 text-right", top ? "text-2xl leading-7 text-glow" : "text-base text-dim")}>{i + 1}</span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                      <FeedName color={color(s.feedId)} className={top ? "font-heading text-xl font-semibold" : "text-base font-medium"}>
                        {s.label}
                      </FeedName>
                      {s.expiring && <Badge tone="accent" icon="bolt">Expiring</Badge>}
                      {s.status !== "out" && <RankPill feed={feeds.find((f) => f.id === s.feedId)} now={now} low={s.status === "low"} />}
                      {s.status === "out" && <StatusPill state="crit">Used up</StatusPill>}
                    </div>
                    <p className={cn("mt-0.5 text-pretty text-dim", top ? "text-base" : "text-sm")}>{s.reason}</p>
                  </div>
                  <span className="shrink-0 text-right">
                    <span className={cn("t-num block text-text", top ? "text-2xl leading-7" : "text-base")}>{s.status === "out" ? "0%" : spareText(s.spare)}</span>
                    <span className="block text-xs text-dim">{s.status === "out" ? "left" : "pace that lasts"}</span>
                  </span>
                </li>
              );
            })}
          </ol>
        </>
      )}
    </Card>
  );
}

const SHOWN_RESETS = 7;

/** "Today 11:40 PM", "Sat 3 PM". */
function shortWhen(at: number, now: number): string {
  const minute = Math.round(at / 60_000) * 60_000;
  const same = new Date(minute).toDateString() === new Date(now).toDateString();
  return `${same ? "Today" : new Date(minute).toLocaleDateString("en-US", { weekday: "short" })} ${clockWords(minute)}`;
}

export function ResetTimeline({ resets, now }: { resets: UpcomingReset[]; now: number }) {
  const { ink } = useUiTheme();
  const [all, setAll] = useState(false);
  const shown = all ? resets : resets.slice(0, SHOWN_RESETS);
  const place = (t: number) => `${((t - now) / (7 * DAY)) * 100}%`;
  // Local midnights by date, so a clock change does not shift them.
  const midnights = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(now);
    d.setHours(0, 0, 0, 0);
    d.setDate(d.getDate() + i + 1);
    return d.getTime();
  }).filter((t) => t < now + 7 * DAY);
  const days = [now, ...midnights];

  return (
    <Card>
      <CardHeader title="Upcoming resets" description="When each limit starts over in the next 7 days." />
      {resets.length === 0 ? (
        <EmptyState icon="refresh" title="No resets to show">Resets appear here once a provider reports when its limits start over.</EmptyState>
      ) : (
        <>
          <div aria-hidden="true" className="relative mb-1 h-5 text-xs text-dim">
            {days.map((t, i) => {
              const width = ((days[i + 1] ?? now + 7 * DAY) - t) / DAY;
              return width < 0.6 ? null : (
                <span key={t} className="absolute truncate pl-1" style={{ left: place(t), width: `${(width / 7) * 100}%` }}>
                  {new Date(t).toLocaleDateString("en-US", { weekday: "short" })}
                </span>
              );
            })}
          </div>
          <ul className="relative flex flex-col">
            <li aria-hidden="true" role="presentation" className="pointer-events-none absolute inset-0">
              {midnights.map((t) => (
                <span key={t} className="absolute inset-y-0 w-px bg-line" style={{ left: place(t) }} />
              ))}
            </li>
            {shown.map((r) => (
              <li key={`${r.feedId}-${r.key}`} className="relative py-1.5">
                <div className="flex items-baseline justify-between gap-3 text-sm">
                  <span className="min-w-0 truncate bg-panel pr-1.5 text-text">
                    <span className="font-medium">{r.label}</span> <span className="text-dim">{r.name}</span>
                  </span>
                  <span className="shrink-0 bg-panel pl-1.5 text-text">
                    <span className="t-num">{shortWhen(r.at, now)}</span>
                    <span className="hidden text-dim sm:inline">{r.pct === null ? ", no fresh reading" : `, ${Math.round(r.pct)}% used`}</span>
                  </span>
                </div>
                <div aria-hidden="true" className="relative mt-1 h-3">
                  <span className="absolute top-[5px] left-0 h-0.5 opacity-60" style={{ width: place(r.at), background: ink(r.color, 3) }} />
                  <span className="absolute top-0 size-3 -translate-x-1/2 rounded-full border-2 border-panel" style={{ left: `clamp(6px, ${place(r.at)}, calc(100% - 6px))`, background: ink(r.color, 3) }} />
                </div>
              </li>
            ))}
          </ul>
          {resets.length > SHOWN_RESETS && (
            <Button variant="quiet" size="sm" className="mt-2" aria-expanded={all} onClick={() => setAll(!all)}>
              {all ? "Show fewer" : `Show all ${resets.length}`}
            </Button>
          )}
        </>
      )}
    </Card>
  );
}

const STATE_WORD: Record<OutlookState, string> = {
  "used-up": "Used up",
  "runs-out": "Runs out early",
  lasts: "On track",
  "too-early": "Just reset",
  balance: "Balance",
  idle: "Idle",
  unknown: "Unknown",
};

/** "Out in 51 min", "Out Sunday", "Out in 11 days": how soon is what tells one run-out from another. */
export function outWord(at: number, now: number): string {
  const minutes = Math.max(1, Math.floor((at - now) / 60_000));
  if (minutes < 60) return `Out in ${minutes} min`;
  if (at - now < DAY) return `Out in ${Math.floor(minutes / 60)} h`;
  if (at - now < 6 * DAY) return `Out ${new Date(at).toLocaleDateString("en-US", { weekday: "long" })}`;
  return `Out in ${Math.floor((at - now) / DAY)} days`;
}

/**
 * The state of a feed in a few words, with its shape. Every page takes its verdict from here. The number beside it
 * is the fullest limit's, so a run-out of another one is named: "5-hour out in 2 h", as on the screens.
 */
export function pill({ binding, level, windows }: Pick<FeedOutlook, "binding" | "level" | "windows">, now: number): { state: StatusState; word: string } {
  if (!binding) return { state: "off", word: "Waiting" };
  if (binding.state === "too-early" && level !== "ok") return { state: LEVEL_STATUS[level], word: "High early" };
  if (binding.state === "unknown" || binding.state === "too-early") return { state: "stale", word: STATE_WORD[binding.state] };
  if (runOutKind(binding) === "rough") return { state: LEVEL_STATUS[level], word: "May run out" };
  if (binding.state === "lasts" && level !== "ok") return { state: LEVEL_STATUS[level], word: "Tight" };
  if (binding.state === "runs-out" && binding.runsOutAt !== null) {
    const word = outWord(binding.runsOutAt, now);
    const fullest = Math.max(...windows.map((w) => Math.round(w.pct ?? 0)));
    const named = Math.round(binding.pct ?? 0) < fullest;
    return { state: LEVEL_STATUS[binding.level], word: named ? `${capital(binding.name.replace(/ limit$/, ""))} ${word.toLowerCase().replace(/(mon|tues|wednes|thurs|fri|satur|sun)day/, capital)}` : word };
  }
  return { state: LEVEL_STATUS[level], word: STATE_WORD[binding.state] };
}

/** "8 points ahead of an even pace": the gap between the bar and its marker, in words. */
function paceText(w: WindowOutlook): string {
  if (w.state === "idle") return "Not running";
  if (w.pct === null) return "No fresh reading";
  const used = `${Math.round(w.pct)}% used`;
  if (w.elapsed === null) return used;
  return `${used}, ${Math.round(w.elapsed * 100)}% of the time gone`;
}

export function PaceList({ feeds, now }: { feeds: FeedSnapshot[]; now: number }) {
  const rank: Record<OutlookLevel, number> = { crit: 0, warn: 1, ok: 2, unknown: 3 };
  const rows = feeds.map((feed) => ({ feed, outlook: feedOutlook(feed, now) })).sort((a, b) => rank[a.outlook.level] - rank[b.outlook.level]);
  if (rows.length === 0) return null;
  return (
    <Card>
      <CardHeader
        title="Will it last?"
        description="The bar is what you have used. The upright mark is how much of the time has gone: past the mark, a limit runs out early; just short of it is tight; well short is on track."
      />
      <ul className="grid gap-x-10 lg:grid-cols-2">
        {rows.map(({ feed, outlook }) => {
          const { state, word } = pill(outlook, now);
          return (
            <li key={feed.id} className="border-t border-line py-4">
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                <h3 className="min-w-0 text-base font-medium">
                  <FeedName color={feed.color}>{feed.label}</FeedName>
                </h3>
                <StatusPill state={state}>{word}</StatusPill>
              </div>
              <p className="mt-1 text-sm text-pretty text-text">{outlook.sentence}</p>
              {outlook.binding?.confidence === "low" && outlook.binding.basis === "recent" && (
                <p className="mt-0.5 text-[0.8125rem] text-dim">Rough estimate based on recent readings. A change in pace can move this time.</p>
              )}
              {outlook.windows.length > 0 && (
                <div className="mt-3 flex flex-col gap-2.5">
                  {outlook.windows.map((w) => (
                    <div key={w.key}>
                      <div className="mb-1 flex flex-wrap justify-between gap-x-3 text-[0.8125rem] text-dim">
                        <span className={cn(runOutKind(w) === "sound" && ["font-medium", w.level === "crit" ? "text-crit" : "text-warn"])}>{capital(w.name)}</span>
                        <span className="t-num">{paceText(w)}</span>
                      </div>
                      <Meter
                        size="sm"
                        label={`${feed.label}, ${w.name}`}
                        value={w.pct ?? feed.windows[w.key].pct}
                        valueText={paceText(w)}
                        warnAt={feed.warnAt}
                        critAt={feed.critAt}
                        level={windowTone(feed.windows[w.key], w)}
                        muted={w.pct === null || w.state === "idle"}
                        marker={w.elapsed === null ? undefined : w.elapsed * 100}
                      />
                    </div>
                  ))}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
