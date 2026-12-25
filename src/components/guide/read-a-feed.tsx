"use client";

import { useState, type ReactNode } from "react";
import { FeedName, LEVEL_STATUS } from "@/components/insights/outlook";
import { useDisplayPalette } from "@/components/display-theme";
import { LcdScreen } from "@/components/lcd-screen";
import { Card, Meter, Segmented, Slider, StatusPill } from "@/components/ui";
import { feedOutlook, limitName, whenWords, type Confidence } from "@/lib/insights";
import { themeWireHex } from "@/lib/theme";
import { exampleReading, resetFor, type ExampleCode } from "./example";
import { Section } from "./parts";

const LIMITS: { value: ExampleCode; label: string }[] = [
  { value: "5H", label: "5 hours" },
  { value: "W", label: "Week" },
  { value: "M", label: "Month" },
];

const LEVEL_WORD = { ok: "Normal", warn: "High", crit: "Critical" } as const;
const TRUST: Record<Confidence, string> = {
  high: "A fair estimate: a good part of the time has passed.",
  medium: "A first estimate. It settles as more time passes.",
  low: "Only a rough guess: very little time has passed.",
  none: "",
};

/** A numbered pin on the example; the list beside it explains each number. */
function Pin({ n }: { n: number }) {
  return (
    <span aria-hidden="true" className="t-num inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-primary text-xs leading-none font-semibold text-on-primary">
      {n}
    </span>
  );
}

function Legend({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <li className="grid grid-cols-[1.25rem_minmax(0,1fr)] gap-2.5 text-sm">
      <Pin n={n} />
      <p className="text-dim">
        <strong className="font-semibold text-text">{title}.</strong> {children}
      </p>
    </li>
  );
}

export function ReadAFeed() {
  const [now] = useState(() => Date.now());
  const [code, setCode] = useState<ExampleCode>("W");
  const [used, setUsed] = useState(55);
  const [gone, setGone] = useState(40);
  const palette = useDisplayPalette();

  const { feed, device } = exampleReading([{ code, used, gone }], now);
  const outlook = feedOutlook(feed, now);
  const verdict = outlook.binding;

  return (
    <Section
      id="read"
      title="How to read a feed"
      intro="A feed is one plan or account. Move the two sliders and watch what changes. This example is worked out by the same code as your real numbers."
    >
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_auto]">
        <Card className="flex flex-col gap-5">
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <FeedName color={feed.color} className="font-heading text-xl font-semibold">{feed.label}</FeedName>
              <Pin n={1} />
              <span className="ml-auto flex items-center gap-2">
                <Pin n={2} />
                <StatusPill state={LEVEL_STATUS[feed.level]}>{LEVEL_WORD[feed.level]}</StatusPill>
              </span>
            </div>
            <div className="mt-4 flex flex-wrap items-end justify-between gap-x-4 gap-y-1">
              <p className="flex items-end gap-2.5">
                <span className="t-num text-5xl leading-none text-text">{used}%</span>
                <span className="pb-0.5 text-sm text-dim">of the {limitName(code)} used</span>
                <span className="pb-0.5"><Pin n={3} /></span>
              </p>
              <p className="flex items-center gap-2 text-sm text-dim">
                Resets {whenWords(resetFor(code, gone, now), now)}
                <Pin n={5} />
              </p>
            </div>
            <div className="mt-3 flex items-start gap-2.5">
              <div className="relative min-w-0 flex-1 pb-5">
                <Meter label={`Example plan, ${limitName(code)}`} value={used} marker={gone} size="lg" />
                {/* Leans toward the middle, so it stays on the bar at both ends. */}
                <span aria-hidden="true" className="absolute bottom-0 text-xs whitespace-nowrap text-dim" style={{ left: `${gone}%`, transform: `translateX(-${gone}%)` }}>
                  {gone}% of the time
                </span>
              </div>
              <Pin n={4} />
            </div>
          </div>

          <div className="grid gap-4 border-t border-line pt-4 sm:grid-cols-2">
            <Slider label="Used so far" value={used} onValueChange={setUsed} format={(v) => `${v}%`} />
            <Slider label="Time that has passed" value={gone} max={99} onValueChange={setGone} format={(v) => `${v}%`} />
            <Segmented label="The limit covers" options={LIMITS} value={code} onValueChange={setCode} block className="sm:col-span-2" />
          </div>

          <div className="border-t border-line pt-4">
            <p className="flex items-center gap-2 text-sm text-dim">
              <Pin n={6} />
              Where it is heading
              {verdict?.state === "runs-out" && <StatusPill state={LEVEL_STATUS[outlook.level]}>Runs out early</StatusPill>}
              {verdict?.state === "lasts" && <StatusPill state={LEVEL_STATUS[outlook.level]}>Lasts</StatusPill>}
              {verdict?.state === "used-up" && <StatusPill state="crit">Used up</StatusPill>}
              {verdict?.state === "too-early" && <StatusPill state="stale">Too early</StatusPill>}
            </p>
            {/* Room for three lines, so the page below does not jump while a slider moves. */}
            <p aria-live="polite" className="mt-2 min-h-21 max-w-prose font-heading text-xl leading-7 text-pretty text-text sm:min-h-14">{outlook.sentence}</p>
            <p className="mt-1 min-h-10 text-sm text-dim sm:min-h-5">{verdict && verdict.state !== "used-up" ? TRUST[verdict.confidence] : ""}</p>
          </div>
        </Card>

        <figure className="mx-auto flex w-60 flex-col gap-2 lg:mx-0">
          <div inert className="overflow-hidden rounded-md border border-line">
            <LcdScreen payload={{ ...device, th: themeWireHex({ ...palette, key: "guide", name: "Guide" }) }} status="live" sweepKey={0} />
          </div>
          <figcaption className="text-center text-sm text-dim">The same reading on the small desk display</figcaption>
        </figure>
      </div>

      <ol className="grid gap-x-8 gap-y-3 sm:grid-cols-2">
        <Legend n={1} title="Name and colour">Each feed keeps its own colour on every display.</Legend>
        <Legend n={2} title="Level">How full the limit is now. It turns high at {feed.warnAt}% and critical at {feed.critAt}%. You can change both marks for each feed.</Legend>
        <Legend n={3} title="Percent used">This counts up. At {used}%, you have {100 - used}% left.</Legend>
        <Legend n={4} title="Bar">The two small ticks under it are the high and critical marks. The upright line shows how much of the time has passed. Colour past that line means you are ahead of an even pace.</Legend>
        <Legend n={5} title="Reset">When the limit starts over at zero.</Legend>
        <Legend n={6} title="Verdict">Whether the limit will last at this pace. A high level is no trouble if the reset is close, and a low one can still run out.</Legend>
      </ol>
    </Section>
  );
}
