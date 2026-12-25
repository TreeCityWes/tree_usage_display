"use client";

import { Icon, type IconName } from "@/components/ui";
import { aroundWords, whenWords, type UpcomingReset } from "@/lib/insights";
import { cn } from "@/lib/utils";
import { countdown, firstToRunOut, nextAnswer, type Answer, type Entry } from "./glance";
import { PanelLink } from "./panel-link";
import { feedHref } from "./use-panel";

const TONE = { ok: "text-ok", warn: "text-warn", crit: "text-crit", none: "text-dim" };

function AnswerCell({ label, icon, answer, onOpen }: { label: string; icon: IconName; answer: Answer; onOpen: (href: string) => void }) {
  return (
    <section
      aria-label={label}
      className={cn("relative min-w-0 rounded-md border border-line bg-panel px-4 py-3 sm:p-4 sm:px-5", answer.feedId && "transition-colors hover:border-edge")}
    >
      <h2 className="flex items-center gap-2 text-sm font-medium text-dim">
        <Icon name={icon} size={18} />
        {label}
      </h2>
      <div className="mt-0.5 flex flex-wrap items-baseline justify-between gap-x-4 sm:mt-1.5">
        <p className="min-w-0 font-heading text-xl sm:text-2xl leading-tight font-semibold text-text [overflow-wrap:anywhere]">
          {answer.feedId ? (
            <PanelLink href={feedHref(answer.feedId)} onOpen={onOpen} className="rounded-sm after:absolute after:inset-0">
              {answer.title}
            </PanelLink>
          ) : (
            answer.title
          )}
        </p>
        {answer.value && <p className={cn("t-num text-xl leading-tight sm:text-2xl whitespace-nowrap", TONE[answer.tone])}>{answer.value}</p>}
      </div>
      {/* On a phone the headline has just said this, and the card opens the feed with the rest. */}
      <p className={cn("mt-1 text-sm text-pretty text-dim", answer.value && "max-sm:sr-only")}>{answer.text}</p>
    </section>
  );
}

function runOutAnswer(list: Entry[], resets: UpcomingReset[], now: number): Answer {
  const first = firstToRunOut(list);
  if (!first) {
    const counted = list.filter((e) => !e.feed.ghost);
    const known = counted.filter((e) => e.outlook.binding && e.outlook.binding.state !== "unknown");
    if (known.length === 0) return { feedId: null, title: "Cannot tell right now", tone: "none", text: "It takes a fresh reading to work this out." };
    const [next] = resets;
    const none = known.length === counted.length ? "No limit is on course to run out early." : "No feed with a fresh reading is on course to run out early.";
    return {
      feedId: null,
      title: "Nothing in sight",
      tone: "ok",
      text: next ? `${none} ${next.label} is the next to reset, in ${countdown(next.at - now)}.` : none,
    };
  }
  const { entry, window: w, state } = first;
  const name = w.name.charAt(0).toUpperCase() + w.name.slice(1);
  const base = { feedId: entry.feed.id, title: entry.feed.label };
  if (state === "used-up") {
    return {
      ...base,
      tone: "crit",
      value: w.resetAt === null ? "used up" : `back in ${countdown(w.resetAt - now)}`,
      text: w.resetAt === null ? `${name}, used up.` : `${name}, used up until it resets ${whenWords(w.resetAt, now)}.`,
    };
  }
  if (state === "may-run-out" && w.runsOutAt === null) {
    return { ...base, tone: "warn", value: "maybe", text: entry.outlook.sentence };
  }
  const at = w.runsOutAt ?? now;
  if (state === "may-run-out") {
    return { ...base, tone: "warn", value: "maybe", text: `${name}, ${aroundWords(at, now)} if this pace holds. It is too soon to be sure.` };
  }
  return {
    ...base,
    tone: w.level === "crit" ? "crit" : "warn",
    value: `in ${countdown(at - now)}`,
    text: `${name}, ${aroundWords(at, now)} at this rate.${w.resetAt === null ? "" : ` It resets ${whenWords(w.resetAt, now)}.`}`,
  };
}

/** The two questions the headline leaves open. */
export function Answers({ list, resets, now, onOpen, className }: { list: Entry[]; resets: UpcomingReset[]; now: number; onOpen: (href: string) => void; className?: string }) {
  return (
    <div className={cn("grid gap-2 sm:grid-cols-2 sm:gap-4", className)}>
      <AnswerCell label="Use next" icon="bolt" answer={nextAnswer(list, now)} onOpen={onOpen} />
      <AnswerCell label="Runs out first" icon="stale" answer={runOutAnswer(list, resets, now)} onOpen={onOpen} />
    </div>
  );
}
