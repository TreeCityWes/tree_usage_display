"use client";

import { ButtonLink } from "@/components/ui";
import { phosphor } from "@/lib/theme";
import { Field, panelStyle, wellStyle } from "./controls";
import { DEFAULT_QUIET } from "./types";
import { TITLE_MAX, useConfig } from "./use-config";

/** What the screens show and when: title, rotation, polling, demo mode, quiet hours, endpoint. */
export function DisplaySection() {
  const {
    apiOnScreens,
    busy,
    commitPollInterval,
    demo,
    demoFull,
    onApiOnScreens,
    onDemo,
    onDemoFull,
    onOrientation,
    onQuiet,
    onTitle,
    orientation,
    origin,
    pollSec,
    quiet,
    setPollSec,
    title,
  } = useConfig();

  return (
    <section className="rounded-sm p-4" style={panelStyle}>
      <h2 className="text-[11px] tracking-[0.22em]" style={{ color: phosphor.accent }}>
        DISPLAY
      </h2>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <Field
          label={`TITLE (${TITLE_MAX} CHARS, DEVICE HEADER)`}
          value={title}
          maxLength={TITLE_MAX}
          placeholder="USAGE MONITOR"
          onChange={onTitle}
        />
        <div className="flex flex-col gap-1">
          <span className="text-[11px] tracking-[0.16em]" style={{ color: phosphor.dim }}>
            ORIENTATION
          </span>
          <div className="flex gap-2" role="radiogroup" aria-label="Screen orientation">
            {(["portrait", "landscape"] as const).map((value) => {
              const active = orientation === value;
              return (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  disabled={busy}
                  onClick={() => void onOrientation(value)}
                  className="h-8 flex-1 rounded-sm text-[11px] tracking-[0.14em] transition-opacity focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--ring)] disabled:opacity-40"
                  style={{
                    background: active ? `${phosphor.glow}22` : "transparent",
                    border: `1px solid ${active ? phosphor.glow : phosphor.line}`,
                    color: active ? phosphor.glow : phosphor.dim,
                  }}
                >
                  {value === "portrait" ? "PORTRAIT 240×320" : "LANDSCAPE 320×240"}
                </button>
              );
            })}
          </div>
          <p className="text-[11px]" style={{ color: phosphor.dim }}>
            The device rotates on its next poll — no reflash needed.
          </p>
        </div>
        <div className="flex flex-col gap-1">
          <span className="text-[11px] tracking-[0.16em]" style={{ color: phosphor.dim }}>
            API FEEDS ON SCREENS
          </span>
          <div className="flex gap-2" role="radiogroup" aria-label="API feeds on the screens">
            {([true, false] as const).map((value) => {
              const active = apiOnScreens === value;
              return (
                <button
                  key={String(value)}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  disabled={busy}
                  onClick={() => void onApiOnScreens(value)}
                  className="h-8 flex-1 rounded-sm text-[11px] tracking-[0.14em] transition-opacity focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--ring)] disabled:opacity-40"
                  style={{
                    background: active ? `${phosphor.glow}22` : "transparent",
                    border: `1px solid ${active ? phosphor.glow : phosphor.line}`,
                    color: active ? phosphor.glow : phosphor.dim,
                  }}
                >
                  {value ? "SHOW" : "HIDE"}
                </button>
              );
            })}
          </div>
          <p className="text-[11px]" style={{ color: phosphor.dim }}>
            Hide keeps API balances off the CYD and phone display; the dashboard still lists them. Demo
            mode always shows its own roster.
          </p>
        </div>
        <label className="flex flex-col gap-1">
          <span className="text-[11px] tracking-[0.16em]" style={{ color: phosphor.dim }}>
            POLL INTERVAL — {pollSec}S
          </span>
          <input
            type="range"
            min={5}
            max={10}
            step={1}
            value={pollSec}
            disabled={busy}
            onChange={(event) => setPollSec(Number(event.target.value))}
            onPointerUp={() => void commitPollInterval(pollSec)}
            onKeyUp={() => void commitPollInterval(pollSec)}
            className="h-8"
            style={{ accentColor: phosphor.accent }}
          />
        </label>
      </div>

      <div
        className="mt-4 rounded-sm p-3"
        style={{ background: phosphor.well, border: `1px solid ${demo ? phosphor.warn : phosphor.line}` }}
      >
        <label className="flex items-center gap-3">
          <input
            type="checkbox"
            checked={demo}
            disabled={busy}
            onChange={(event) => void onDemo(event.target.checked)}
            style={{ accentColor: phosphor.warn, width: 16, height: 16 }}
          />
          <span
            className="text-[13px] tracking-[0.14em]"
            style={{ color: demo ? phosphor.warn : phosphor.text }}
          >
            DEMO MODE {demo ? "— ON (FAKE NUMBERS)" : "— OFF"}
          </span>
        </label>
        <p className="mt-2 text-[11px]" style={{ color: phosphor.dim }}>
          For screen recordings: the device and the LCD preview play a 64-second scripted story
          on four API feeds (one climbs through warn and crit, then resets) instead of your real
          numbers. Switching it on restarts the story on both screens. The dashboard&apos;s FEEDS
          panel still shows the real values, collectors keep running, and nothing stored is
          changed — switch it off and the device is back to real numbers on the next poll.
        </p>
        <label className="mt-3 flex items-center gap-3">
          <input
            type="checkbox"
            checked={demoFull}
            disabled={busy}
            onChange={(event) => void onDemoFull(event.target.checked)}
            style={{ accentColor: phosphor.warn, width: 14, height: 14 }}
          />
          <span className="text-[12px] tracking-[0.14em]" style={{ color: phosphor.text }}>
            FULL ROSTER (QA)
          </span>
        </label>
        <p className="mt-1 text-[11px]" style={{ color: phosphor.dim }}>
          Instead of the story, fake numbers on every configured feed, for checking layouts with
          a full screen.
        </p>
      </div>

      <div className="mt-3 rounded-sm p-3" style={wellStyle}>
        <label className="flex items-center gap-3">
          <input
            type="checkbox"
            checked={quiet !== null}
            disabled={busy}
            onChange={(event) => void onQuiet(event.target.checked ? DEFAULT_QUIET : null)}
            style={{ accentColor: phosphor.accent }}
          />
          <span className="text-[12px] tracking-[0.14em]" style={{ color: phosphor.text }}>
            QUIET HOURS
          </span>
        </label>
        <p className="mt-1 text-[11px]" style={{ color: phosphor.dim }}>
          The device dims between these times, read from the server&apos;s local clock. A start
          after the end wraps past midnight.
        </p>
        {quiet && (
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            <Field
              label="START"
              type="time"
              value={quiet.start}
              onChange={(value) => value && void onQuiet({ ...quiet, start: value })}
            />
            <Field
              label="END"
              type="time"
              value={quiet.end}
              onChange={(value) => value && void onQuiet({ ...quiet, end: value })}
            />
          </div>
        )}
      </div>

      <div className="mt-3 rounded-sm p-3" style={wellStyle}>
        <span className="text-[11px] tracking-[0.16em]" style={{ color: phosphor.dim }}>
          DEVICE ENDPOINT
        </span>
        <code className="mt-1 block text-[11px]" style={{ color: phosphor.text }}>
          {origin ? `${origin}/api/device` : "http://<lan-ip>:43127/api/device"}
        </code>
        <p className="mt-1 text-[11px]" style={{ color: phosphor.dim }}>
          Enter this URL (with your LAN IP) in the device&apos;s captive setup portal — or bake
          it into firmware/include/secrets.h before flashing. If the server sets DEVICE_TOKEN,
          the device sends it as X-Quota-Token.
        </p>
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-sm p-3" style={wellStyle}>
        <p className="min-w-0 flex-1 basis-56 text-[13px]" style={{ color: phosphor.text }}>
          Streaming? Show your usage in OBS with a transparent overlay.
        </p>
        <ButtonLink href="/overlay/studio" iconEnd="chevron-right">
          Build a stream overlay
        </ButtonLink>
      </div>
    </section>
  );
}
