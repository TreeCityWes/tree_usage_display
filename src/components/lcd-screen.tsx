"use client";

import { CYD_FACE_PREVIEWS } from "@/components/cyd-faces";
import { ServerClock } from "@/components/server-clock";
import { cydFace } from "@/lib/faces";
import { clamp } from "@/lib/utils";
import { themeFromWire, unlitColor, type ThemeSpec } from "@/lib/theme";
import { checkedLabel, DEVICE_FEEDS_MAX, resetDuration } from "@/lib/display";
import {
  CYD_EDGE,
  FONT_H,
  isIdleWindow,
  rosterLayout,
  type RosterPage as RosterPageGeom,
  type RosterRowGeom,
  type RosterSlotGeom,
  type TftFont,
} from "@/lib/roster-layout";
import { feedState, hasReset } from "@/lib/tile-layout";
import type { DeviceFeed, DevicePayload } from "@/lib/types";

/**
 * Twin of the firmware 0.5.3 renderer: portrait 240×320, landscape 320×240.
 * One roster page in layout A (one full-width row per feed, the rows filling
 * the content area, every window side by side as code, bar and percent, no
 * threshold ticks, quiet unlit cells), then one detail screen per feed. A
 * single feed skips the roster and stays on its detail screen. The roster
 * geometry and texts are `rosterLayout()` in `@/lib/roster-layout`, a mirror
 * of firmware's `cyd_roster.h`; both print the same golden table
 * (firmware/tests/golden/roster_a.txt), so they cannot drift apart.
 *
 * Colors follow the payload's `th` wire theme when present (parsed back into a
 * ThemeSpec), so the preview matches a themed device; absence falls back to the
 * phosphor default, exactly like older firmware.
 */

/** Inverse of themeWireHex(): parse the payload's `th` into a partial ThemeSpec. */
function themeFromPayload(payload: DevicePayload | null): ThemeSpec {
  return themeFromWire(payload?.th);
}

/** Roster pages before the detail screens: one, unless there is at most a single feed. */
export function rosterPageCount(payload: DevicePayload | null): number {
  return (payload?.f.length ?? 0) > 1 ? 1 : 0;
}

/** Screens BOOT cycles through: the roster page (2+ feeds) and one detail per feed; 1 when empty. */
export function deviceScreenCount(payload: DevicePayload | null): number {
  const feeds = payload?.f.length ?? 0;
  return Math.max(1, rosterPageCount(payload) + feeds);
}

/** CSS size for a TFT font: FONT2 (16 px line), FONT4 (26 px line). */
const CSS_FONT: Record<TftFont, number> = { 2: 12, 4: 19 };

/** Firmware fmtDur(): minutes → "32M" / "6H" / "3D". */
function fmtDur(min: number): string {
  if (min < 100) return `${min}M`;
  if (min < 6000) return `${Math.floor(min / 60)}H`;
  return `${Math.floor(min / 1440)}D`;
}

/** Firmware windowName(): window code → detail-section name. */
function windowName(k: string): string {
  const names: Record<string, string> = {
    H: "HOUR",
    "5H": "5 HOUR",
    D: "DAY",
    W: "WEEK",
    M: "MONTH",
    BAL: "BALANCE",
  };
  return names[k] ?? k;
}

/** Firmware fmtQty(): "1234" under 10k, then "12k". */
function fmtQty(v: number): string {
  return v < 10000 ? `${v}` : `${Math.floor(v / 1000)}k`;
}

/** The feed's name as the firmware prints it: no stale marker (the device says STALE in its status slot instead). */
function feedName(feed: DeviceFeed, max?: number): string {
  return max ? feed.n.slice(0, max) : feed.n;
}

/** Firmware levelColor(): 2+ = crit, 1 = warn, else the theme's glow. */
function levelColor(spec: ThemeSpec, lv: DeviceFeed["lv"]): string {
  if (lv === "crit") return spec.crit;
  if (lv === "warn") return spec.warn;
  return spec.glow;
}

/** Absolutely placed TFT-style text: one line, the font's line height, clipped to `maxW`. */
function TftText({
  x,
  y,
  font,
  color,
  text,
  align = "left",
  maxW,
  name = false,
}: {
  x: number;
  y: number;
  font: TftFont;
  color: string;
  text: string;
  align?: "left" | "right";
  maxW?: number;
  name?: boolean;
}) {
  if (!text) return null;
  return (
    <span
      className={`absolute overflow-hidden whitespace-nowrap ${
        name ? "font-[family-name:var(--font-chakra)] tracking-wider" : "font-[family-name:var(--font-share)]"
      }`}
      style={{
        top: y,
        ...(align === "right" ? { right: x, textAlign: "right" } : { left: x }),
        height: FONT_H[font],
        lineHeight: `${FONT_H[font]}px`,
        fontSize: CSS_FONT[font],
        maxWidth: maxW,
        color,
      }}
    >
      {text}
    </span>
  );
}

/** A roster bar: `cells` cells with 1 px gaps, `lit` in the level colour, the last lit one the needle. */
function RosterBar({ slot, top, color, needle, unlit }: { slot: RosterSlotGeom; top: number; color: string; needle: string; unlit: string }) {
  return (
    <span aria-hidden="true" className="absolute flex" style={{ left: slot.barX, top: top + slot.barDy, height: slot.barH, gap: 1 }}>
      {Array.from({ length: slot.cells }, (_, c) => (
        <span
          key={c}
          style={{
            width: slot.cell,
            height: slot.barH,
            background: c < slot.lit ? (c === slot.lit - 1 ? needle : color) : unlit,
          }}
        />
      ))}
    </span>
  );
}

/** One layout-A row: separator, name, status, and a code/bar/percent slot per window. */
export function RosterRow({ geom, page, spec, scrW }: { geom: RosterRowGeom; page: RosterPageGeom; spec: ThemeSpec; scrW: number }) {
  const { feed } = geom;
  // A stale or ghosted feed's numbers are last-known, not current: its codes, bars and percents are dimmed
  // like the firmware's. Its name is not: drawRosterA prints every name in textInk(), which is `text` while
  // the link is up (a lost link replaces this screen), and the status word says STALE or TRACKED.
  const muted = feed.g === 1 || feed.st === 1;
  const unlit = unlitColor(spec);
  return (
    <>
      {geom.sepY >= 0 && (
        <div
          aria-hidden="true"
          className="absolute"
          style={{ left: CYD_EDGE, top: geom.sepY, width: scrW - 2 * CYD_EDGE, height: 1, background: spec.panel }}
        />
      )}
      <TftText
        x={page.nameX}
        y={geom.nameY}
        font={page.font}
        maxW={geom.nameRoom}
        color={spec.text}
        text={geom.name}
        name
      />
      {geom.status && (
        <TftText x={geom.statusX} y={geom.statusY} font={2} maxW={page.statusRoom} color={spec.dim} text={geom.status} />
      )}
      {geom.slots.map((slot, j) => {
        const win = slot.win;
        const quiet = muted || slot.idle || slot.waiting || win === null;
        const color = quiet || win === null ? spec.dim : levelColor(spec, win.lv);
        const textY = geom.top + slot.textDy;
        return (
          <span key={win?.k ?? `slot-${j}`}>
            <TftText x={slot.codeX} y={textY} font={2} maxW={slot.codeW} color={muted ? spec.dim : spec.accent} text={slot.code} />
            <RosterBar slot={slot} top={geom.top} color={color} needle={muted ? spec.dim : spec.text} unlit={unlit} />
            <TftText x={scrW - slot.pctRight} y={textY} font={2} align="right" color={color} text={slot.pct} />
          </span>
        );
      })}
    </>
  );
}

/** The layout-A roster page: every feed (up to DEVICE_FEEDS_MAX), rows filling the content area. */
function RosterPage({ feeds, spec, landscape }: { feeds: DeviceFeed[]; spec: ThemeSpec; landscape: boolean }) {
  const geom = rosterLayout(feeds.slice(0, DEVICE_FEEDS_MAX), landscape);
  const scrW = landscape ? 320 : 240;
  return (
    <div className="absolute inset-0">
      {geom.rows.map((row) => (
        <RosterRow key={row.feed.id} geom={row} page={geom.page} spec={spec} scrW={scrW} />
      ))}
    </div>
  );
}

/** Per-feed detail screen — both orientations, mirroring drawDetailScreen(). */
function DetailScreen({
  feed,
  spec,
  index,
  total,
  landscape,
}: {
  feed: DeviceFeed;
  spec: ThemeSpec;
  index: number;
  total: number;
  landscape: boolean;
}) {
  const ghost = feed.g === 1 || feed.st === 1;
  const w = landscape ? 320 : 240;
  const usd = feed.u === "usd";
  const longName = feed.n.length > 10;
  // The state word outranks the ETA and every reset, as in the CYD's status slot and detail rows
  // (cydStatusText, cydDetailRowText): a stale or tracked feed says so instead of counting down.
  const state = feedState(feed);
  const stateWord = state && state !== "waiting" ? state.toUpperCase() : null;
  return (
    <div className="absolute inset-0">
      <span
        className="absolute font-[family-name:var(--font-chakra)] leading-none tracking-wider"
        style={{
          left: 4,
          top: longName ? 34 : 28,
          fontSize: longName ? 12 : 19,
          color: ghost ? spec.dim : spec.glow,
        }}
      >
        {feedName(feed)}
      </span>
      <span className="absolute text-[9px] uppercase leading-none" style={{ left: 4, top: 58, color: spec.dim }}>
        {checkedLabel(feed.age)}
      </span>
      <span className="absolute text-[9px] leading-none" style={{ right: 4, top: 30, color: spec.dim }}>
        FEED {index + 1}/{total}
      </span>
      {feed.w.length !== 1 && <span
        className="absolute text-[9px] leading-none"
        style={{ right: 4, top: 44, color: ghost ? spec.dim : levelColor(spec, feed.lv) }}
      >
        {feed.pd ?? (feed.w.length === 0 ? "-- MAX" : `${feed.p}% MAX`)}
      </span>}
      {stateWord ? (
        <span className="absolute text-[9px] leading-none" style={{ right: 4, top: 58, color: spec.dim }}>
          {stateWord}
        </span>
      ) : (
        feed.eta &&
        feed.w.length !== 1 && (
          <span className="absolute text-[9px] leading-none" style={{ right: 4, top: 58, color: spec.warn }}>
            {feed.eta}
          </span>
        )
      )}

      {feed.w.length === 0 ? (
        // Mirrors the firmware: a configured feed with no good reading yet.
        <div className="absolute text-center" style={{ left: 0, width: w, top: landscape ? 116 : 156 }}>
          <div className="text-[26px] leading-none" style={{ color: ghost ? spec.dim : spec.warn }}>WAITING</div>
          <div className="mt-[10px] text-[12px] leading-none" style={{ color: spec.dim }}>for the first reading</div>
          <div className="mt-[8px] text-[12px] leading-none" style={{ color: spec.dim }}>Check /config if this stays</div>
        </div>
      ) : feed.w.length === 1 ? (() => {
        const win = feed.w[0];
        const idle = isIdleWindow(win);
        const color = ghost || idle ? spec.dim : levelColor(spec, win.lv);
        const top = landscape ? 82 : 104;
        return (
          <div className="absolute" style={{ left: 12, top, width: w - 24 }}>
            <div className="absolute text-[12px] leading-none" style={{ top: 0, color: ghost ? spec.dim : spec.accent }}>{windowName(win.k)}</div>
            <div className="absolute text-[26px] leading-none tabular-nums" style={{ top: 24, color }}>{idle ? "idle" : win.d ?? `${win.p}%`}</div>
            <div className="absolute text-[9px] leading-none" style={{ top: 54, color: spec.dim }}>{win.k === "BAL" ? "PREPAID LEFT" : feed.u === "usd" ? "SPENT" : "USED"}</div>
            <div className="absolute w-full h-[10px]" style={{ top: 72, background: spec.panel }}>
              <div className="h-full" style={{ width: `${idle ? 0 : clamp(win.p, 0, 100)}%`, background: color }} />
            </div>
            {!stateWord && win.k !== "BAL" && hasReset(win) && <div className="absolute text-[12px] leading-none" style={{ top: 96, color: ghost ? spec.dim : spec.text }}>RESET IN {resetDuration(win.r)}</div>}
          </div>
        );
      })() : feed.w.slice(0, 3).map((win, i) => {
        const idle = isIdleWindow(win);
        const color = ghost || idle ? spec.dim : levelColor(spec, win.lv);
        const frac = idle ? "NO SESSION" : usd ? `$${fmtQty(win.u)}/$${fmtQty(win.l)}` : `${fmtQty(win.u)}/${fmtQty(win.l)}`;
        const reset = stateWord ?? (win.k !== "BAL" && hasReset(win) ? `RESET ${fmtDur(win.r)}` : null);
        const fill = idle ? 0 : clamp(win.p, 0, 100);
        const value = idle ? "idle" : win.d ?? `${win.p}%`;
        if (!landscape) {
          const sy = 78 + i * 70;
          return (
            <div key={win.k} className="absolute" style={{ top: sy, left: 0, width: w }}>
              <span
                className="absolute font-[family-name:var(--font-chakra)] text-[12px] leading-none"
                style={{ left: 4, top: 0, color: ghost ? spec.dim : spec.accent }}
              >
                {windowName(win.k)}
              </span>
              <span
                className="absolute font-[family-name:var(--font-share)] text-[12px] leading-none"
                style={{ right: 4, top: 0, color }}
              >
                {value}
              </span>
              <div className="absolute h-[8px]" style={{ left: 4, top: 20, width: w - 8, background: spec.panel }}>
                <div className="h-full" style={{ width: `${fill}%`, background: color }} />
              </div>
              <span className="absolute text-[9px] leading-none" style={{ left: 4, top: 34, color: spec.dim }}>
                {frac}
              </span>
              {reset && (
                <span className="absolute text-[9px] leading-none" style={{ right: 4, top: 34, color: spec.dim }}>
                  {reset}
                </span>
              )}
            </div>
          );
        }
        const sx = 4 + i * 106;
        return (
          <div key={win.k} className="absolute" style={{ left: sx, top: 78, width: 100 }}>
            <span
              className="absolute font-[family-name:var(--font-chakra)] text-[12px] leading-none"
              style={{ left: 0, top: 0, color: ghost ? spec.dim : spec.accent }}
            >
              {windowName(win.k)}
            </span>
            <span
              className="absolute font-[family-name:var(--font-share)] text-[18px] leading-none"
              style={{ left: 0, top: 18, color }}
            >
              {value}
            </span>
            <div className="absolute h-[8px] w-[100px]" style={{ left: 0, top: 48, background: spec.panel }}>
              <div className="h-full" style={{ width: `${fill}%`, background: color }} />
            </div>
            <span className="absolute text-[9px] leading-none" style={{ left: 0, top: 62, color: spec.dim }}>
              {frac}
            </span>
            {reset && (
              <span className="absolute text-[9px] leading-none" style={{ left: 0, top: 74, color: spec.dim }}>
                {reset}
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}

export function LcdScreen({
  payload,
  status,
  sweepKey,
  screenIndex = 0,
  autoCycle = false,
}: {
  payload: DevicePayload | null;
  status: "loading" | "live" | "error";
  sweepKey: number;
  /** Which device screen shows: roster pages first, then per-feed details. */
  screenIndex?: number;
  /** Mirrors the firmware footer mode text (long-press BOOT toggles it). */
  autoCycle?: boolean;
}) {
  const spec = themeFromPayload(payload);
  const roster = payload?.f ?? [];
  const landscape = payload?.o === 1;
  const scrW = landscape ? 320 : 240;
  const scrH = landscape ? 240 : 320;
  /** Height between the header rule's band (y 0-25) and the footer (its rule at H-25). */
  const bodyH = scrH - 25 - 25;

  // Firmware: the roster page (2+ feeds) then one detail per feed; a lone feed pins its detail.
  const pageCount = rosterPageCount(payload);
  const totalScreens = deviceScreenCount(payload);
  const screen = ((screenIndex % totalScreens) + totalScreens) % totalScreens;
  const detailFeed = screen >= pageCount ? roster[screen - pageCount] ?? null : null;

  // The roster page's face (payload `fc`): a CYD face draws the roster box; classic draws layout A.
  const FacePreview = CYD_FACE_PREVIEWS[cydFace(payload?.fc)];

  const mode = payload?.demo === 1 ? "DEMO" : autoCycle ? "AUTO" : "MANUAL";
  const modeColor = payload?.demo === 1 ? spec.warn : autoCycle ? spec.glow : spec.dim;

  return (
    <div
      role="img"
      aria-label={`LCD preview: ${roster.length} feeds, ${payload?.a ?? 0} alerting — ${
        status === "live" ? "link up" : status === "error" ? "link down" : "syncing"
      }`}
      className="relative overflow-hidden"
      style={{
        width: scrW,
        height: scrH,
        background: spec.bg,
        color: spec.glow,
        boxShadow: `inset 0 0 40px ${spec.glow}0c`,
        fontFamily: "var(--font-share)",
      }}
    >
      <div
        key={sweepKey}
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 z-20 h-8 animate-[lcd-sweep_700ms_ease-out]"
        style={{
          background: `linear-gradient(180deg, ${spec.accent}33, ${spec.accent}00)`,
        }}
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-30 opacity-10 mix-blend-overlay"
        style={{
          backgroundImage:
            "repeating-linear-gradient(to bottom, rgba(0,0,0,0.4) 0px, rgba(0,0,0,0.4) 1px, transparent 1px, transparent 3px)",
        }}
      />

      {payload?.dim === 1 && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-40"
          style={{ background: "rgba(0,0,0,0.55)" }}
        />
      )}

      <header className="flex h-[24px] items-center justify-between px-1.5 text-[10px] tracking-[0.12em]">
        <span className="font-[family-name:var(--font-chakra)]" style={{ color: spec.glow }}>
          {payload?.hdr || "USAGE MONITOR"}
        </span>
        <ServerClock time={payload?.t} color={spec.text} />
      </header>
      <div className="h-px" style={{ background: spec.line }} />

      {status === "error" ? (
        <div
          className="flex flex-col items-center justify-center px-6 text-center"
          style={{ height: bodyH }}
        >
          <div className="font-[family-name:var(--font-chakra)] text-[18px] tracking-[0.3em]" style={{ color: spec.crit }}>
            LINK DOWN
          </div>
          <p className="mt-3 text-[11px] leading-4" style={{ color: spec.dim }}>
            No snapshot from /api/device. Check the companion server, then wait for the next poll.
          </p>
        </div>
      ) : roster.length === 0 && status === "loading" ? (
        <div
          className="flex flex-col items-center justify-center px-6 text-center"
          style={{ height: bodyH }}
        >
          <div className="font-[family-name:var(--font-chakra)] text-[16px] tracking-[0.28em]" style={{ color: spec.warn }}>
            SYNCING
          </div>
          <p className="mt-3 text-[11px] leading-4" style={{ color: spec.dim }}>
            Waiting for the first snapshot from the companion server.
          </p>
        </div>
      ) : roster.length === 0 ? (
        <div
          className="flex flex-col items-center justify-center px-6 text-center"
          style={{ height: bodyH }}
        >
          <div className="font-[family-name:var(--font-chakra)] text-[16px] tracking-[0.28em]" style={{ color: spec.warn }}>
            NO FEEDS
          </div>
          <p className="mt-3 text-[11px] leading-4" style={{ color: spec.dim }}>
            Paste a provider key on the /config page, or add a manual feed there. Feeds appear
            here as soon as one is configured.
          </p>
        </div>
      ) : detailFeed ? (
        <DetailScreen feed={detailFeed} spec={spec} index={screen - pageCount} total={roster.length} landscape={landscape} />
      ) : FacePreview ? (
        <div className="absolute inset-0">
          <FacePreview feeds={roster.slice(0, DEVICE_FEEDS_MAX)} spec={spec} landscape={landscape} offline={false} />
        </div>
      ) : (
        <RosterPage feeds={roster} spec={spec} landscape={landscape} />
      )}

      <footer
        className="absolute right-0 bottom-0 left-0 box-content flex h-[24px] items-center justify-between px-1.5 text-[9px] tracking-[0.14em]"
        style={{ borderTop: `1px solid ${spec.line}` }}
      >
        <span style={{ color: modeColor }}>{mode}</span>
        <span aria-hidden="true" className="flex items-center gap-[4px]">
          {Array.from({ length: Math.min(totalScreens, pageCount + 8) }).map((_, i) => (
            <span
              key={i}
              className="h-[5px] w-[6px]"
              style={
                i === screen
                  ? { background: i < pageCount ? spec.accent : spec.glow }
                  : { border: `1px solid ${spec.line}` }
              }
            />
          ))}
        </span>
        <span style={{ color: (payload?.a ?? 0) > 0 ? spec.warn : spec.dim }}>
          {(payload?.a ?? 0) > 0 ? `ALERT ${payload?.a}` : "NOMINAL"}
        </span>
      </footer>
    </div>
  );
}
