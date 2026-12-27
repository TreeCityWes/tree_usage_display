"use client";

import { useState } from "react";
import { LEVEL_STATUS } from "@/components/insights/outlook";
import { useUiTheme } from "@/components/display-theme";
import { AreaChart, Card, Segmented, StatusIcon } from "@/components/ui";
import { feedOutlook, ROUGH, TOO_EARLY } from "@/lib/insights";
import { exampleReading, patternReading, type Pattern } from "./example";
import { Facts, Section } from "./parts";

const PATTERNS: { value: Pattern; label: string }[] = [
  { value: "steady", label: "Steady" },
  { value: "fast", label: "Fast" },
  { value: "burst", label: "Burst" },
  { value: "early", label: "New" },
];

const LESSON: Record<Pattern, string> = {
  steady: "Usage grows more slowly than time passes, so the line reaches the reset below 100%.",
  fast: "Usage grows faster than time passes. The line hits 100% before the reset, and you would have to wait.",
  burst: "Most of the time was quiet, then the last half hour was busy. The forecast follows the last half hour, so one calm hour changes it. A weekly or monthly limit follows its average instead, until it is nearly full.",
  early: "A few minutes say nothing about five hours. No forecast is drawn until enough time has passed.",
};

export function Pace() {
  const [now] = useState(() => Date.now());
  const [pattern, setPattern] = useState<Pattern>("fast");
  const { ink } = useUiTheme();
  const { points, limit } = patternReading(pattern, now);
  const { feed } = exampleReading([limit], now);
  const { binding, sentence, level } = feedOutlook(feed, now);
  const last = points[points.length - 1];
  const { resetAt, runsOutAt, projected } = binding ?? {};
  const forecast =
    !resetAt || projected == null ? [] : runsOutAt ? [last, { t: runsOutAt, v: 100 }, { t: resetAt, v: 100 }] : [last, { t: resetAt, v: projected }];

  return (
    <Section id="pace" title="Pace and forecasts" intro="Pace compares how much you have used with how much time has passed. Half used at half time is an even pace.">
      <Card>
        <Segmented label="Example" hideLabel options={PATTERNS} value={pattern} onValueChange={setPattern} block />
        <div className="mt-4">
          <AreaChart
            label="Example 5-hour limit, percent used"
            points={resetAt && forecast.length === 0 ? [...points, { t: resetAt, v: null }] : points}
            forecast={forecast}
            max={100}
            color={ink(feed.color, 3)}
            formatValue={(v) => `${Math.round(v)}%`}
          />
        </div>
        <p className="mt-3 flex gap-2 text-base text-pretty text-text">
          <StatusIcon state={binding?.state === "too-early" ? "stale" : LEVEL_STATUS[level]} className="mt-1 shrink-0" />
          <span aria-live="polite">{sentence}</span>
        </p>
        <p className="mt-1.5 max-w-prose text-sm text-dim">{LESSON[pattern]}</p>
      </Card>

      <div>
        <h3 className="mb-2.5 font-heading text-lg font-semibold text-text">When not to trust a forecast</h3>
        <Facts
          icon="warn"
          items={[
            <>Early on. Nothing is forecast in the first {Math.round(TOO_EARLY * 100)}% of a period, or the first {Math.round(ROUGH * 100)}% if you have used little. Just after that it is marked as a rough guess.</>,
            <>When your day is about to change. It assumes you carry on as before, and it does not know about lunch, sleep or weekends.</>,
            <>After a burst. <b className="text-text">OUT ~3:40PM</b> on a display follows roughly the last half hour while your use is climbing. For a weekly or monthly limit that only counts when it would be full within three hours.</>,
            <>When the feed is stale or gives no reset time. Then no forecast is shown at all.</>,
          ]}
        />
      </div>
    </Section>
  );
}
