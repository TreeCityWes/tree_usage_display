"use client";

import { FeedName, outWord, pill } from "@/components/insights/outlook";
import { Card, Icon, Meter, Sparkline, StatusPill } from "@/components/ui";
import { runOutKind, windowTone, type WindowOutlook } from "@/lib/insights";
import type { AlertLevel, FeedSnapshot, WindowKey, WindowSnapshot } from "@/lib/types";
import { cn } from "@/lib/utils";
import { countdown, freshnessNote, mainWindow, windowText, type Entry } from "./glance";
import { PanelLink } from "./panel-link";
import { feedHref } from "./use-panel";

type FeedProps = { entry: Entry; now: number; onOpen: (href: string) => void };

const LEVEL_INK = { ok: "text-text", warn: "text-warn", crit: "text-crit" };
/** A curve in a feed's own orange would read as a warning. The name's bar keeps that colour. */
const SPARK_INK = { ok: "var(--ui-ink-glow)", warn: "var(--ui-ink-warn)", crit: "var(--ui-ink-crit)" };
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** When the window starts over, or why there is no such time. */
function resetText(w: WindowOutlook, now: number): string {
  if (w.state === "idle") return "starts with your next use";
  if (w.code === "BAL") return "never resets";
  if (w.resetAt === null) return "reset not known";
  return w.resetAt <= now ? "resetting" : `resets in ${countdown(w.resetAt - now)}`;
}

function WindowMeter({ feed, window, outlook, now, size }: { feed: FeedSnapshot; window: WindowSnapshot; outlook: WindowOutlook; now: number; size: "sm" | "md" }) {
  return (
    <Meter
      size={size}
      label={`${feed.label}, ${outlook.name}`}
      value={window.pct}
      valueText={window.idle ? "Not running" : `${Math.round(window.pct)} percent used, ${resetText(outlook, now)}${feed.stale ? ", old reading" : ""}`}
      warnAt={feed.warnAt}
      critAt={feed.critAt}
      level={windowTone(window, outlook)}
      muted={feed.stale || feed.ghost || window.idle}
      marker={outlook.elapsed === null ? undefined : outlook.elapsed * 100}
    />
  );
}

/** Name, state and the link that covers the whole card. */
function Title({ entry: { feed }, onOpen, className }: Omit<FeedProps, "now"> & { className?: string }) {
  return (
    <h3 className={cn("min-w-0 font-heading font-semibold", className)}>
      <PanelLink href={feedHref(feed.id)} onOpen={onOpen} data-feed-link className="flex max-w-full rounded-sm after:absolute after:inset-0 after:rounded-md focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-offset-2 focus-visible:after:outline-focus">
        <FeedName color={feed.color} className="max-w-full">{feed.label}</FeedName>
      </PanelLink>
    </h3>
  );
}

/** The feed's state in a word, with its shape. */
export function FeedState({ entry: { feed, outlook }, now }: { entry: Entry; now: number }) {
  if (feed.ghost) return <StatusPill state="off">Dimmed</StatusPill>;
  if (feed.stale && outlook.binding) return <StatusPill state="stale">Old reading</StatusPill>;
  const { state, word } = pill(outlook, now);
  const uncertain = outlook.binding?.confidence === "low" && outlook.binding.basis === "recent";
  return <StatusPill state={state}>{uncertain ? `Estimate · ${word}` : word}</StatusPill>;
}

/** The level of a feed's big number: its bar's. */
function numberLevel({ feed, outlook }: Entry): AlertLevel {
  const main = mainWindow(feed);
  const w = outlook.windows.find((o) => o.key === main?.key);
  return main && w ? windowTone(main, w) : (main?.level ?? "ok");
}

function numberInk(entry: Entry): string {
  const { feed } = entry;
  const main = mainWindow(feed);
  return !main || feed.stale || feed.ghost || main.idle ? "text-dim" : LEVEL_INK[numberLevel(entry)];
}

/** `className` places it in the grid. A card that spans columns lays its number and its limits side by side. */
export function FeedCard({ entry, now, onOpen, lone, className }: FeedProps & { lone?: boolean; className?: string }) {
  const { feed, outlook } = entry;
  const main = mainWindow(feed);
  const quiet = feed.stale || feed.ghost || main?.idle;
  const spark = main?.spark ?? [];
  // A curve under "last 24 hours" needs a reading from them.
  const drawn = spark.filter((v) => v !== null).length > 1 && !(feed.stale && feed.checkedAt !== undefined && now - feed.checkedAt > 24 * 3_600_000);
  // An old reading's sentence already says when it was taken.
  const note = feed.stale && outlook.binding ? null : freshnessNote(feed, now);
  // With several limits, the ones that run out are marked and say when, in the reset's place.
  const early = (w: WindowOutlook) => !quiet && outlook.windows.length > 1 && runOutKind(w) === "sound";
  return (
    <Card as="li" className={cn("@container relative flex flex-col transition-colors hover:border-edge", className)}>
      <div className="flex items-start justify-between gap-3">
        <Title entry={entry} onOpen={onOpen} className="text-lg leading-6" />
        <FeedState entry={entry} now={now} />
      </div>

      {main === null ? (
        <p className="mt-3 flex items-center gap-2 text-sm text-dim">
          <Icon name="refresh" size={18} />
          Waiting for the first reading.
        </p>
      ) : (
        <div className="mt-2 flex flex-col @[36rem]:grid @[36rem]:grid-cols-[2fr_3fr] @[36rem]:gap-x-10">
          <div className="flex items-start gap-5">
            <div className="shrink-0">
              <p className={cn("t-num leading-none", lone ? "text-7xl" : "text-5xl", numberInk(entry))}>
                {main.idle ? "0" : Math.round(main.pct)}
                <span className="text-[0.55em]">%</span>
              </p>
              <p className="mt-1 text-[0.8125rem] text-dim">of the {outlook.windows.find((w) => w.key === main.key)?.name} used</p>
            </div>
            {drawn && (
              <div className="flex min-w-0 flex-1 flex-col">
                {/* The dashed line is 100%. The same height on every card, so equal readings stand equally high. */}
                <div className="h-12 border-t border-dashed border-line">
                  <Sparkline values={spark} max={Math.max(100, ...spark.map((v) => v ?? 0))} height="100%" color={quiet ? "var(--ui-ink-dim)" : SPARK_INK[numberLevel(entry)]} label={`${feed.label}, last 24 hours, highest ${Math.round(Math.max(...spark.map((v) => v ?? 0)))}%`} />
                </div>
                <p aria-hidden="true" className="mt-1 text-right text-[0.8125rem] text-dim">last 24 hours</p>
              </div>
            )}
          </div>
          <ul className="mt-3 flex flex-col gap-2.5">
            {outlook.windows.map((w) => {
              const window = feed.windows[w.key];
              return (
                <li key={w.key}>
                  <div className="mb-1 flex flex-wrap items-baseline justify-between gap-x-3 text-[0.8125rem]">
                    <span className="text-text">
                      <span className={cn(early(w) && ["font-medium", LEVEL_INK[windowTone(window, w)]])}>{capital(w.name)}</span>
                      {/* A single percent is the big number already. */}
                      {(outlook.windows.length > 1 || feed.unit === "usd" || w.code === "BAL") && <span className="t-num ml-2 text-dim">{window.idle ? "idle" : windowText(feed, window)}</span>}
                    </span>
                    {early(w) ? (
                      <span className={cn("t-num", LEVEL_INK[windowTone(window, w)])}>{outWord(w.runsOutAt!, now).replace(/^O/, "o")}</span>
                    ) : (
                      <span className="t-num text-dim">{resetText(w, now)}</span>
                    )}
                  </div>
                  <WindowMeter feed={feed} window={window} outlook={w} now={now} size="sm" />
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {main !== null && <p className="mt-3 text-sm text-pretty text-text">{outlook.sentence}</p>}
      {note && (
        <p className={cn("mt-2 flex items-center gap-1.5 text-[0.8125rem]", feed.stale ? "text-warn" : "text-dim")}>
          {feed.stale && <Icon name="stale" size={14} />}
          {note}
        </p>
      )}
    </Card>
  );
}

/** One line per feed, its limits in columns so they compare down the list. */
export function FeedRow({ entry, now, onOpen, columns }: FeedProps & { columns: WindowKey[] }) {
  const { feed, outlook } = entry;
  const main = mainWindow(feed);
  const quiet = feed.stale || feed.ghost || main?.idle;
  const spark = main?.spark ?? [];
  return (
    <li className="relative grid items-center gap-x-5 gap-y-2 px-4 py-3 transition-colors first:rounded-t-md last:rounded-b-md hover:bg-hover @2xl:grid-cols-[minmax(0,11rem)_4rem_minmax(0,1fr)] @4xl:grid-cols-[minmax(0,13rem)_4.5rem_minmax(0,1fr)_7rem]">
      <div className="flex min-w-0 items-center justify-between gap-x-3 gap-y-1 @2xl:flex-col @2xl:items-start">
        <Title entry={entry} onOpen={onOpen} className="max-w-full text-base leading-5" />
        <div className="flex items-center gap-3">
          <FeedState entry={entry} now={now} />
          <span className={cn("t-num text-2xl leading-none @2xl:hidden", numberInk(entry))}>{main ? `${Math.round(main.pct)}%` : "–"}</span>
        </div>
      </div>
      <p className={cn("t-num hidden text-right text-3xl leading-none @2xl:block", numberInk(entry))}>{main ? `${Math.round(main.pct)}%` : "–"}</p>
      {main === null ? (
        <p className="text-sm text-dim">Waiting for the first reading.</p>
      ) : (
        <ul className="grid gap-x-5" style={{ gridTemplateColumns: `repeat(${columns.length}, minmax(0, 1fr))` }}>
          {outlook.windows.map((w) => {
            const window = feed.windows[w.key];
            return (
              <li key={w.key} style={{ gridColumn: columns.indexOf(w.key) + 1 }}>
                <div className="t-num mb-1 flex justify-between gap-2 text-[0.8125rem] whitespace-nowrap">
                  <span className="text-text">
                    {w.code === "BAL" ? "Balance" : w.code} <span className="text-dim">{window.idle ? "idle" : windowText(feed, window)}</span>
                  </span>
                  {w.resetAt !== null && w.resetAt > now && (
                    <span className="hidden truncate text-dim @xl:inline">
                      <span className="sr-only">resets in </span>
                      {countdown(w.resetAt - now)}
                    </span>
                  )}
                </div>
                <WindowMeter feed={feed} window={window} outlook={w} now={now} size="sm" />
                {w.resetAt !== null && w.resetAt > now && (
                  <p className="t-num text-[0.8125rem] whitespace-nowrap text-dim @xl:hidden">
                    <span className="sr-only">resets in </span>
                    {countdown(w.resetAt - now)}
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <div className="hidden @4xl:block">
        {spark.filter((v) => v !== null).length > 1 && <Sparkline values={spark} max={100} height={30} color={quiet ? "var(--ui-ink-dim)" : SPARK_INK[numberLevel(entry)]} />}
      </div>
    </li>
  );
}
