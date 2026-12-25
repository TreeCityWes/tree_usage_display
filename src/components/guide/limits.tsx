"use client";

import { useState } from "react";
import { LEVEL_STATUS } from "@/components/insights/outlook";
import { Card, CardHeader, Meter, Slider, StatusIcon } from "@/components/ui";
import { feedOutlook } from "@/lib/insights";
import { cn } from "@/lib/utils";
import { exampleReading } from "./example";
import { Section } from "./parts";

const FIVE_HOUR = 5;
const WEEK_HOURS = 168;

/** One week, drawn to scale: how often each kind of limit starts over. */
function Week() {
  const rows = [
    { name: "5-hour", note: "starts over many times a week", parts: Math.ceil(WEEK_HOURS / FIVE_HOUR) },
    { name: "Weekly", note: "starts over once", parts: 1 },
    { name: "Monthly", note: "this week is about a quarter of it", parts: 0 },
  ];
  return (
    <div className="flex flex-col gap-4">
      <ul className="flex flex-col gap-4">
      {rows.map(({ name, note, parts }) => (
        <li key={name}>
          <div className="mb-1.5 flex flex-wrap items-baseline gap-x-2">
            <span className="text-sm font-semibold text-text">{name}</span>
            <span className="text-sm text-dim">{note}</span>
          </div>
          <div aria-hidden="true" className="flex h-5 gap-px overflow-hidden rounded-[2px]">
            {parts === 0 ? (
              <span className="h-full flex-1 border-y border-l border-dashed border-edge bg-well [border-right:0]" />
            ) : (
              Array.from({ length: parts }, (_, i) => <span key={i} className="h-full flex-1 bg-accent opacity-70" />)
            )}
          </div>
        </li>
      ))}
      </ul>
      <div aria-hidden="true" className="flex justify-between text-xs text-dim">
        <span>Start of the week</span>
        <span>End</span>
      </div>
    </div>
  );
}

export function Limits() {
  const [now] = useState(() => Date.now());
  const [short, setShort] = useState(20);
  const [long, setLong] = useState(94);
  const { feed } = exampleReading([{ code: "5H", used: short, gone: 60 }, { code: "W", used: long, gone: 50 }], now);
  const { binding, sentence, level } = feedOutlook(feed, now);
  const row = (name: string, code: string, value: number) => (
    <div>
      <p className="mb-1.5 flex items-baseline gap-2 text-sm">
        <span className={cn(binding?.code === code ? "font-semibold text-text" : "text-dim")}>{name}</span>
        {binding?.code === code && <span className="text-xs text-accent">decides</span>}
        <span className="t-num ml-auto text-lg leading-none text-text">{value}%</span>
      </p>
      <Meter label={`Example, ${name.toLowerCase()}`} value={value} />
    </div>
  );

  return (
    <Section
      id="limits"
      title="Why one plan has several limits"
      intro="A short limit keeps you from using a whole week’s worth in one evening. A long one caps the total. They run at the same time, and everything you do counts toward all of them."
    >
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader level={3} title="One week, to scale" />
          <Week />
          <p className="mt-4 text-sm text-dim">A 5-hour limit often starts with your first use, so it can sit idle between sessions. Weekly and monthly ones usually have a set reset time.</p>
        </Card>
        <Card>
          <CardHeader level={3} title="The one that runs out first stops you" />
          <div className="flex flex-col gap-3">
            {row("5-hour limit", "5H", short)}
            {row("Weekly limit", "W", long)}
          </div>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <Slider label="5-hour limit used" value={short} onValueChange={setShort} format={(v) => `${v}%`} />
            <Slider label="Weekly limit used" value={long} onValueChange={setLong} format={(v) => `${v}%`} />
          </div>
          <p className="mt-3 flex min-h-15 gap-2 text-sm text-pretty text-text sm:min-h-10">
            <StatusIcon state={LEVEL_STATUS[level]} className="mt-0.5 shrink-0" />
            <span aria-live="polite">{sentence}</span>
          </p>
        </Card>
      </div>
      <p className="max-w-prose text-sm text-dim">
        The displays use short codes: <b className="text-text">5H</b> is 5 hours, <b className="text-text">W</b> a week, <b className="text-text">M</b> a month and <b className="text-text">BAL</b> a balance.
        The app shows only the limits a provider reports. If your plan has no 5-hour limit, none is shown.
      </p>
    </Section>
  );
}
