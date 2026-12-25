"use client";

import { useState } from "react";
import { DisplayThemeProvider } from "@/components/display-theme";
import { ButtonLink, Card, CardHeader, Input, Segmented, Slider, Switch } from "@/components/ui";
import { advanceClock, clockFace } from "@/lib/clock";
import { fromHhMm, minutesOfDay, timeLabel, toHhMm } from "@/lib/day-clock";
import type { ClockPrefs } from "@/lib/types";
import { ChoiceCards } from "./controls";
import { QuietDial } from "./quiet-dial";
import { DEFAULT_QUIET, type QuietHours } from "./types";
import { TITLE_MAX, useConfig } from "./use-config";
import { useSaved } from "./use-saved";
import { useServer, useServerNow, useShownLook } from "./use-server";
import { ZoneNote } from "./zone-note";

/** The header strip as the screens draw it, with the server's time running. */
function HeaderPreview({ title, clock }: { title: string; clock: Required<ClockPrefs> }) {
  const { theme } = useShownLook();
  const { info } = useServer();
  const now = useServerNow(1000);
  const time = now === null || !info ? "--:--:--" : advanceClock("00:00:00", (((now + info.offsetMin * 60_000) % 86_400_000) + 86_400_000) % 86_400_000);
  const { text, suffix } = clockFace(time, clock.h12 ? (clock.hideSeconds ? "12s" : "12") : clock.hideSeconds ? "24s" : undefined);
  return (
    <DisplayThemeProvider theme={theme} className="overflow-hidden rounded-md border border-edge bg-bg text-text">
      <div aria-hidden="true" className="flex items-baseline justify-between gap-4 border-b border-line px-4 pt-4 pb-3 font-mono">
        <span className="min-w-0 truncate text-xl tracking-wide text-glow">{title.toUpperCase()}</span>
        <span className="t-num shrink-0 text-xl text-text">
          {text}
          {suffix && <span className="ml-1 text-sm">{suffix}</span>}
        </span>
      </div>
      <div aria-hidden="true" className="flex flex-col gap-2 px-4 pt-3 pb-4">
        {[72, 41].map((pct) => (
          <span key={pct} className="block h-2 rounded-[2px] bg-line">
            <span className="block h-full rounded-[2px] bg-dim" style={{ width: `${pct}%` }} />
          </span>
        ))}
      </div>
    </DisplayThemeProvider>
  );
}

function HeaderCard() {
  const { config, onTitle, saveConfig, title } = useConfig();
  /** Held here while the field is empty: the server never stores an empty title. */
  const [empty, setEmpty] = useState(false);
  const [clock, setClock] = useSaved<Required<ClockPrefs>>({ h12: config?.clock?.h12 === true, hideSeconds: config?.clock?.hideSeconds === true }, (next) => saveConfig({ clock: next }));
  return (
    <Card>
      <CardHeader title="Title and clock" description="The strip along the top of every screen." />
      <div className="grid gap-x-6 gap-y-5 lg:grid-cols-2">
        <div className="flex flex-col gap-5 lg:order-2">
          <HeaderPreview title={title} clock={clock} />
          <Switch label="Show seconds" checked={!clock.hideSeconds} onCheckedChange={(on) => setClock({ ...clock, hideSeconds: !on })} />
        </div>
        <div className="flex flex-col gap-5">
          <Input
            label="Title"
            value={empty ? "" : title}
            maxLength={TITLE_MAX}
            autoComplete="off"
            hint={empty ? `The screens keep “${title}” until you type a new title.` : `Shown in capitals. ${TITLE_MAX - title.length} of ${TITLE_MAX} characters left.`}
            onValueChange={(next) => {
              setEmpty(!next.trim());
              if (next.trim()) onTitle(next);
            }}
            onBlur={() => setEmpty(false)}
          />
          <Segmented
            label="Clock"
            options={[
              { value: "24", label: "24-hour" },
              { value: "12", label: "12-hour" },
            ]}
            value={clock.h12 ? "12" : "24"}
            onValueChange={(next) => setClock({ ...clock, h12: next === "12" })}
          />
        </div>
      </div>
    </Card>
  );
}

/** The small display as it stands on the desk, with its USB cable and a few feeds on the screen. */
function BoardPicture({ sideways }: { sideways: boolean }) {
  const [w, h] = sideways ? [64, 48] : [48, 64];
  const x = 40 - w / 2;
  const y = 40 - h / 2;
  const bars = sideways ? 3 : 5;
  return (
    <svg viewBox="0 0 80 80" width={80} height={80} aria-hidden="true" className="shrink-0">
      <rect x={x - 4} y={y - 4} width={w + 8} height={h + 8} rx={5} className="fill-panel stroke-edge" strokeWidth={1.5} />
      <rect x={x} y={y} width={w} height={h} rx={1.5} className="fill-bg" />
      <rect x={x + 4} y={y + 4} width={18} height={3} className="fill-glow" />
      <rect x={x + w - 14} y={y + 4} width={10} height={3} className="fill-text" />
      {Array.from({ length: bars }, (_, i) => (
        <g key={i}>
          <rect x={x + 4} y={y + 12 + i * 10} width={w - 8} height={5} className="fill-line" />
          <rect x={x + 4} y={y + 12 + i * 10} width={(w - 8) * [0.7, 0.35, 0.9, 0.5, 0.2][i]} height={5} className="fill-accent" />
        </g>
      ))}
    </svg>
  );
}

function QuietCard() {
  const { config, onQuiet, quiet } = useConfig();
  const { info } = useServer();
  const now = useServerNow();
  const h12 = config?.clock?.h12 === true;
  /** What is being dragged or typed, until it is let go. */
  const [draft, setDraft] = useState<QuietHours | null>(null);
  const shown = draft ?? quiet ?? DEFAULT_QUIET;
  const [start, end] = [fromHhMm(shown.start) ?? 0, fromHhMm(shown.end) ?? 0];
  const save = (next: QuietHours) => {
    setDraft(null);
    if (next.start !== quiet?.start || next.end !== quiet?.end) void onQuiet(next);
  };
  const field = (key: "start" | "end", label: string) => (
    <Input
      label={label}
      type="time"
      value={shown[key]}
      onValueChange={(value) => value && setDraft({ ...shown, [key]: value })}
      onBlur={() => draft && save(draft)}
      onKeyDown={(event) => event.key === "Enter" && draft && save(draft)}
    />
  );
  return (
    <Card>
      <CardHeader title="Quiet hours" description="The small display switches its screen off and phones go nearly dark. A tap wakes the small display for 30 seconds." />
      <Switch label="Dim the screens at night" checked={quiet !== null} onCheckedChange={(on) => void onQuiet(on ? DEFAULT_QUIET : null)} />
      {quiet && (
        <div className="mt-5 grid items-center gap-6 md:grid-cols-2">
          <QuietDial
            start={start}
            end={end}
            h12={h12}
            now={now !== null && info ? minutesOfDay(now, info.offsetMin) : null}
            onChange={(a, b, done) => {
              const next = { start: toHhMm(a), end: toHhMm(b) };
              if (done) save(next);
              else setDraft(next);
            }}
          />
          <div className="flex flex-col gap-4">
            <div className="grid grid-cols-[repeat(auto-fit,minmax(8.5rem,1fr))] gap-3">
              {field("start", "From")}
              {field("end", "Until")}
            </div>
            <p className="text-sm text-dim">
              {start === end
                ? "Both times are the same, so the screens never dim. Move one of them."
                : `Dim from ${timeLabel(start, h12)} until ${timeLabel(end, h12)}${end < start ? " the next morning" : ""}. Drag the moon or the sun, or type the times.`}
            </p>
            <ZoneNote />
          </div>
        </div>
      )}
    </Card>
  );
}

/** What the screens show and when: header, rotation, refresh, quiet hours, demo mode, stream overlay. */
export function DisplaySection() {
  const { apiOnScreens, commitPollInterval, demo, demoFull, onApiOnScreens, onDemo, onDemoFull, onOrientation, orientation, pollSec, setPollSec } = useConfig();
  return (
    <div className="flex flex-col gap-4">
      <HeaderCard />

      <Card>
        <CardHeader title="Small display" description="It turns by itself within ten seconds. A phone simply follows how you hold it." />
        <ChoiceCards
          label="Which way up"
          className="sm:grid-cols-2"
          value={orientation}
          onValueChange={(next) => void onOrientation(next)}
          options={[
            { value: "portrait", title: "Upright", note: "240 by 320. Names sit above their bars.", art: <BoardPicture sideways={false} /> },
            { value: "landscape", title: "Sideways", note: "320 by 240. Names sit in a column beside their bars.", art: <BoardPicture sideways /> },
          ]}
        />
      </Card>

      <Card>
        <CardHeader title="What the screens show" />
        <div className="flex flex-col gap-5">
          <Switch
            label="Show API feeds"
            hint="API feeds count money spent, not a plan's limit. Off keeps them on the dashboard only."
            checked={apiOnScreens}
            onCheckedChange={(on) => void onApiOnScreens(on)}
          />
          <Slider
            label="Refresh every"
            hint="How often a screen asks this server for numbers. The providers themselves are asked less often."
            min={5}
            max={10}
            value={pollSec}
            format={(sec) => `${sec} s`}
            onValueChange={setPollSec}
            onPointerUp={() => void commitPollInterval(pollSec)}
            onKeyUp={() => void commitPollInterval(pollSec)}
            onBlur={() => void commitPollInterval(pollSec)}
          />
        </div>
      </Card>

      <QuietCard />

      <Card>
        <CardHeader title="Demo mode" description="Fills the screens with made-up numbers, for recordings and screenshots. While it is on, no provider is asked and no alert is sent. Your last real readings return when you switch it off." />
        <Switch label="Show made-up numbers" hint={demo ? "The screens are showing a demo now." : undefined} checked={demo} onCheckedChange={(on) => void onDemo(on)} />
        <div className="mt-5 border-t border-line pt-4">
          <ChoiceCards
            label="Which demo"
            className="sm:grid-cols-2"
            value={demoFull ? "full" : "showreel"}
            onValueChange={(next) => void onDemoFull(next === "full")}
            options={[
              { value: "showreel", title: "A short story", note: "Four feeds for 64 seconds: one climbs to critical, then resets. Drawer Meters adds a steady 50% gauge and a Runway forecast. It starts over each time you switch the demo on." },
              { value: "full", title: "All your feeds", note: "Made-up numbers on every feed you have, to see how a full screen looks." },
            ]}
          />
        </div>
      </Card>

      <Card>
        <CardHeader
          className="mb-0"
          title="Stream overlay"
          description="Show your usage over a video in OBS, with a see-through background."
          actions={
            <ButtonLink href="/overlay/studio" iconEnd="chevron-right">
              Build an overlay
            </ButtonLink>
          }
        />
      </Card>
    </div>
  );
}
