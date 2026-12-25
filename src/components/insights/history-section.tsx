"use client";

import { useId, useMemo, useState } from "react";
import { Button, Card, CardHeader, Disclosure, EmptyState, InfoTip, Segmented, useToast } from "@/components/ui";
import { feedOutlook, limitName, runOutKind, whenWords, aroundWords, windowStart, type OutlookLevel } from "@/lib/insights";
import type { FeedSnapshot, HistoryFeed, HistoryPayload, HistoryWindow } from "@/lib/types";
import type { ChartPoint } from "@/lib/ui-chart";
import { cn } from "@/lib/utils";
import { ChartKey, HistoryChart, type ChartRow } from "./history-chart";
import { FeedName } from "./outlook";
import { cycleFacts, DAY, highest, historyCsv, historyLine, HOUR, typicalWeek, weekPattern } from "./usage-stats";
import { busiest, WeekHeatmap } from "./week-heatmap";

export const RANGES = [
  { value: "1", label: "24 hours" },
  { value: "7", label: "7 days" },
  { value: "30", label: "30 days" },
  { value: "90", label: "90 days" },
] as const;
export type RangeDays = (typeof RANGES)[number]["value"];

const MAX_FEEDS = 6;
type Kind = "long" | "short";

const lengthOf = (w: HistoryWindow, now: number) => {
  const start = windowStart(w.key, w.code, now);
  return start === null ? Infinity : now - start;
};
/** The feed's longest or shortest limit. A feed with one limit shows it either way. */
function pick(feed: HistoryFeed, kind: Kind, now: number): HistoryWindow {
  return [...feed.windows].sort((a, b) => (lengthOf(a, now) - lengthOf(b, now)) * (kind === "long" ? -1 : 1))[0];
}

/** "Weekly", "5-hour, hourly": the limits a choice stands for. */
function kindLabel(feeds: HistoryFeed[], kind: Kind, now: number): string {
  const names = new Set(feeds.filter((f) => f.windows.length > 1).map((f) => limitName(pick(f, kind, now).code).replace(/ limit$/, "")));
  const text = [...names].join(", ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

const LEVEL_RANK: Record<OutlookLevel, number> = { crit: 0, warn: 1, ok: 2, unknown: 3 };

function download(text: string, name: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export type HistorySectionProps = {
  history: HistoryPayload;
  /** Days `history` covers; differs from `range` while another range loads. */
  days: number;
  range: RangeDays;
  onRangeChange: (range: RangeDays) => void;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  feeds: FeedSnapshot[];
  now: number;
};

export function HistorySection({ history, days, range, onRangeChange, loading, error, onRetry, feeds, now }: HistorySectionProps) {
  const { toast } = useToast();
  const chipsId = useId();
  const [kind, setKind] = useState<Kind>("long");
  // Starts on the feed most in need of attention; after that it is the reader's choice.
  const [chosen, setChosen] = useState<string[]>(() => {
    const level = (id: string) => {
      const feed = feeds.find((f) => f.id === id);
      return feed ? LEVEL_RANK[feedOutlook(feed, now).level] : 9;
    };
    return [...history.feeds].sort((a, b) => level(a.id) - level(b.id)).slice(0, 1).map((f) => f.id);
  });

  const canPickLimit = history.feeds.some((f) => f.windows.length > 1);
  const picked = useMemo(
    () => history.feeds.filter((f) => chosen.includes(f.id)).map((feed) => ({ feed, window: pick(feed, kind, history.to) })),
    [history, chosen, kind],
  );
  const lines = useMemo(() => picked.map(({ window }) => historyLine(window)), [picked]);
  const facts = useMemo(() => picked.map(({ window }) => (window.code === "BAL" ? null : cycleFacts(window))), [picked]);
  const counted = facts.some(Boolean);
  const week = useMemo(() => typicalWeek(picked.map(({ window }) => weekPattern(window))), [picked]);

  const firstAt = Math.min(...picked.map(({ window }) => window.points[0][0]));
  // A new install has nothing to draw for most of a long range, so start where the readings do.
  const from = picked.length > 0 && firstAt - history.from > (history.to - history.from) * 0.05 ? firstAt : history.from;
  const until = Math.max(now, history.to);

  const rows: ChartRow[] = picked.map(({ feed, window }, i) => {
    const live = feeds.find((f) => f.id === feed.id);
    const outlook = live && feedOutlook(live, now).windows.find((w) => w.key === window.key && w.code === window.code);
    let forecast: ChartPoint[] = [];
    let forecastEnd: string | undefined;
    if (outlook && outlook.pct !== null && outlook.projected !== null && outlook.resetAt !== null && lines[i].mode === "readings") {
      const out = outlook.runsOutAt;
      forecast = [{ t: until, v: outlook.pct }, out === null ? { t: outlook.resetAt, v: outlook.projected } : { t: out, v: 100 }];
      forecastEnd = out === null ? `about ${Math.round(outlook.projected)}% at the reset` : `${runOutKind(outlook) === "rough" ? "may run out" : "runs out"} ${aroundWords(out, now)}`;
    }
    const last = window.points[window.points.length - 1];
    const latest = `${Math.round(last[1])}% ${until - last[0] < 0.5 * HOUR ? "now" : "at the last reading"}`;
    return { id: feed.id, label: feed.label, name: limitName(window.code), color: feed.color, line: lines[i], latest, warnAt: live?.warnAt ?? 70, critAt: live?.critAt ?? 90, forecast, forecastEnd };
  });
  const ahead = Math.max(0, ...rows.map((r) => (r.forecast[1]?.t ?? until) - until));
  const to = until + Math.min(ahead, (until - from) * 0.5);
  const recordedDays = picked.length > 0 ? (history.to - firstAt) / DAY : 0;

  const toggle = (id: string) => setChosen((now) => (now.includes(id) ? now.filter((c) => c !== id) : [...now, id]));
  const exportCsv = () => {
    const { text, rows: count } = historyCsv(history, chosen);
    download(text, `usage-history-${new Date(history.to).toISOString().slice(0, 10)}-${days}d.csv`);
    toast({ title: "CSV saved", detail: `${count.toLocaleString("en-US")} rows, every limit of the feeds you picked. Times are UTC.`, tone: "ok" });
  };

  const names = picked.map(({ feed }) => feed.label);
  const scope = names.length <= 2 ? names.join(" and ") : `${names.length} feeds`;

  return (
    <section aria-labelledby={`${chipsId}-h`} className="mt-4 flex flex-col gap-5 border-t border-line pt-8">
      <div>
        <h2 id={`${chipsId}-h`} className="font-heading text-2xl font-semibold text-text">History</h2>
        <p className="mt-1 text-base text-dim">How you have been using your limits, and what that says about them.</p>
      </div>

      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
          <Segmented label="Range" options={RANGES} value={range} onValueChange={onRangeChange} />
          {canPickLimit && (
            <Segmented<Kind>
              label="Limit"
              options={[{ value: "long", label: kindLabel(history.feeds, "long", history.to) }, { value: "short", label: kindLabel(history.feeds, "short", history.to) }]}
              value={kind}
              onValueChange={setKind}
            />
          )}
          <Button icon="download" className="sm:ml-auto" disabled={picked.length === 0} onClick={exportCsv}>Export CSV</Button>
        </div>
        <div role="group" aria-labelledby={chipsId}>
          <p id={chipsId} className="mb-1.5 text-sm font-medium text-text">Feeds <span className="font-normal text-dim">pick up to {MAX_FEEDS} to compare</span></p>
          <div className="flex flex-wrap gap-2">
            {history.feeds.map((feed) => {
              const on = chosen.includes(feed.id);
              return (
                <button
                  key={feed.id}
                  type="button"
                  aria-pressed={on}
                  disabled={!on && picked.length >= MAX_FEEDS}
                  onClick={() => toggle(feed.id)}
                  className={cn(
                    "inline-flex h-10 max-w-full cursor-pointer items-center rounded-sm border px-3 text-sm transition-colors disabled:cursor-not-allowed disabled:opacity-50",
                    on ? "border-focus bg-soft-accent font-semibold" : "border-edge hover:bg-hover",
                  )}
                >
                  <FeedName color={feed.color} className={on ? undefined : "text-dim"}>{feed.label}</FeedName>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {error && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-crit/50 bg-soft-crit px-4 py-3 text-sm text-text">
          <p>The history could not be loaded. {error}</p>
          <Button size="sm" onClick={onRetry}>Try again</Button>
        </div>
      )}

      {picked.length === 0 ? (
        <Card>
          <EmptyState icon="chart" title="Pick a feed">Choose at least one feed above to see its history.</EmptyState>
        </Card>
      ) : (
        <div aria-busy={loading} className={cn("flex flex-col gap-5 transition-opacity", loading && "opacity-50")}>
          <Card>
            <CardHeader
              level={3}
              title="Percent used"
              description={
                from > history.from
                  ? `Readings began ${whenWords(from, now).replace(/^at /, "today at ")}. The chart fills in from there.`
                  : rows.some((r) => r.line.mode === "daily")
                    ? "Limits that reset many times in this range show the highest reading of each day."
                    : undefined
              }
            />
            <HistoryChart rows={rows} from={from} now={until} to={to} />
            <ChartKey forecast={rows.some((r) => r.forecast.length > 0)} resets={rows.some((r) => r.line.resets.length > 0)} />
          </Card>

          <div className={cn("grid items-start gap-5", counted && picked.length <= 2 && "lg:grid-cols-[3fr_2fr]")}>
            <Card>
              <CardHeader
                level={3}
                title="When you use it"
                description={week && recordedDays >= 1 && days >= 7 ? busiest(week) : undefined}
                actions={
                  <InfoTip label="About this chart">
                    It counts how much the reading rose in each hour, not how high it stood. Hours that were recorded more than once are averaged{picked.length > 1 ? ", and every feed counts the same" : ""}.
                  </InfoTip>
                }
              />
              {days < 7 ? (
                <EmptyState icon="chart" title="A day is too short for a pattern" action={<Button onClick={() => onRangeChange("30")}>Show 30 days</Button>}>
                  Pick 7 days or more to see which hours of the week you use the most.
                </EmptyState>
              ) : recordedDays < 1 ? (
                <EmptyState icon="chart" title="Not enough readings yet">
                  This fills in after the first full day, and shows a dependable pattern after about two weeks.
                </EmptyState>
              ) : week === null ? (
                <EmptyState icon="chart" title="No usage in this range">{scope} did not go up at all.</EmptyState>
              ) : (
                <>
                  <WeekHeatmap week={week} label={`When ${scope} was used, by weekday and hour`} />
                  {recordedDays < 14 && <p className="mt-2 text-[0.8125rem] text-dim">Based on {Math.round(recordedDays) === 1 ? "one day" : `${Math.round(recordedDays)} days`} of readings, so one unusual day still shows.</p>}
                </>
              )}
            </Card>

            {counted && (
              <Card>
                <CardHeader level={3} title="How much you get out of it" description="From limits that started and reset within this range." />
                <ul className={cn("grid gap-x-10", picked.length > 2 && "sm:grid-cols-2 lg:grid-cols-3")}>
                  {picked.map(({ feed, window }, i) => {
                    const f = facts[i];
                    const live = feeds.find((s) => s.id === feed.id)?.windows[window.key];
                    const next = live && live.code === window.code && !live.idle && !live.noReset && live.resetAt > now ? live.resetAt : null;
                    return (
                      <li key={feed.id} className={cn("border-t border-line py-4", picked.length <= 2 && "first:border-t-0 first:pt-0 last:pb-0")}>
                        <p className="flex items-baseline gap-2 text-sm">
                          <FeedName color={feed.color} className="text-base font-medium">{feed.label}</FeedName>
                          <span className="shrink-0 text-dim">{limitName(window.code)}</span>
                        </p>
                        {f ? (
                          <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3">
                            <Fact name="Average peak" value={`${Math.round(f.averagePeak)}%`} />
                            <Fact name="Left unused at the reset" value={`${Math.round(f.unused)}%`} />
                            <Fact name="Hit the limit" value={f.hitLimit === 0 ? "Never" : `${f.hitLimit} of ${f.cycles}`} />
                            <Fact name="Resets counted" value={String(f.cycles)} />
                          </dl>
                        ) : (
                          <p className="mt-1.5 text-sm text-pretty text-dim">
                            {window.code === "BAL"
                              ? "A balance does not reset, so there is nothing to compare."
                              : `No ${limitName(window.code).replace(/ limit$/, "")} period was recorded from start to end in this range. ${next === null || days < 30 ? "Try a longer range." : `The current one ends ${whenWords(next, now)}.`}`}
                          </p>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </Card>
            )}
          </div>

          <ReadingsTable rows={rows} days={days} />
        </div>
      )}
    </section>
  );
}

function Fact({ name, value }: { name: string; value: string }) {
  return (
    <div className="flex flex-col-reverse">
      <dt className="text-[0.8125rem] leading-snug text-dim">{name}</dt>
      <dd className="t-num text-2xl leading-tight text-text">{value}</dd>
    </div>
  );
}

/** The chart as numbers: the highest reading of each day, or of each hour over a single day. */
function ReadingsTable({ rows, days }: { rows: ChartRow[]; days: number }) {
  const per = days === 1 ? "hour" : "day";
  const slot = (t: number) => {
    const d = new Date(t);
    if (per === "day") d.setHours(0, 0, 0, 0);
    return per === "day" ? d.getTime() : Math.floor(t / HOUR) * HOUR;
  };
  const columns = rows.map((row) => new Map(highest(row.line.readings, per).map(([t, v]) => [slot(t), v])));
  const slots = [...new Set(columns.flatMap((c) => [...c.keys()]))].sort((a, b) => b - a);
  const word = (t: number) =>
    new Date(t).toLocaleString("en-US", per === "day" ? { weekday: "short", month: "short", day: "numeric" } : { weekday: "short", hour: "numeric" });
  return (
    <Disclosure title="Show the numbers" meta={`Highest each ${per}`}>
      <div className="max-h-96 overflow-auto" tabIndex={0} role="region" aria-label="Readings table">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-dim">
              <th scope="col" className="sticky top-0 bg-panel py-2 pr-4 font-medium">{per === "day" ? "Day" : "Hour"}</th>
              {rows.map((r) => <th key={r.id} scope="col" className="sticky top-0 bg-panel px-2 py-2 text-right font-medium">{r.label}</th>)}
            </tr>
          </thead>
          <tbody>
            {slots.map((t) => (
              <tr key={t} className="border-t border-line">
                <th scope="row" className="py-1.5 pr-4 text-left font-normal whitespace-nowrap text-text">{word(t)}</th>
                {columns.map((c, i) => <td key={rows[i].id} className="t-num px-2 py-1.5 text-right text-text">{c.has(t) ? `${Math.round(c.get(t) ?? 0)}%` : "–"}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Disclosure>
  );
}
