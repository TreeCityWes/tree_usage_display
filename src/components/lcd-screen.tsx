"use client";

import { ServerClock } from "@/components/server-clock";
import { clamp } from "@/lib/utils";
import { themeFromWire, type ThemeSpec } from "@/lib/theme";
import { checkedLabel, meterColumn, resetDuration } from "@/lib/display";
import type { DeviceFeed, DevicePayload, DeviceWindow } from "@/lib/types";

/**
 * Twin of the firmware 0.3.0 renderer: portrait 240×320, landscape 320×240,
 * roster pages (SUBSCRIPTION / API / VIEW ALL) then one detail screen per feed.
 * Firmware 0.4.0 (spec-final §3, Day 5–6) draws one roster page with segment
 * glyphs; this preview is rebuilt to match on Day 9 (§7). Until then it shows
 * the older layout.
 *
 * Colors follow the payload's `th` wire theme when present (parsed back into a
 * ThemeSpec), so the preview matches a themed device; absence falls back to the
 * phosphor default, exactly like older firmware.
 */

/** Inverse of themeWireHex(): parse the payload's `th` into a partial ThemeSpec. */
function themeFromPayload(payload: DevicePayload | null): ThemeSpec {
  return themeFromWire(payload?.th);
}

/** Mirrors firmware pageGroupFor()/pageTitle(): which rosters exist for a payload. */
export function devicePages(roster: DeviceFeed[]): ("S" | "A" | "ALL")[] {
  const sub = roster.filter((f) => f.pg !== "A").length;
  const api = roster.filter((f) => f.pg === "A").length;
  if (sub > 0 && api > 0) return ["S", "A"];
  if (api > 0) return ["A"];
  if (sub > 0) return ["S"];
  return ["ALL"];
}

export function deviceScreenCount(payload: DevicePayload | null): number {
  const roster = payload?.f ?? [];
  if (roster.length === 0) return 1;
  return devicePages(roster).length + roster.length;
}

const PAGE_TITLE = { S: "SUBSCRIPTION", A: "API", ALL: "VIEW ALL" } as const;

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

/**
 * Roster rows show at most two windows: the shortest and longest the provider
 * meters (payload order is shortest-first), so a 5H/W split reads as burn-rate
 * vs plan budget. A worst middle window swaps in over the calmer end so an
 * alerting window is never hidden. Mirrors firmware pickWindows().
 */
function pickWindows(feed: DeviceFeed): DeviceWindow[] {
  const w = feed.w;
  if (w.length <= 2) return w;
  let a = 0;
  let b = w.length - 1;
  let wi = 0;
  for (let j = 1; j < w.length; j++) {
    if (w[j].p > w[wi].p) wi = j;
  }
  if (wi !== a && wi !== b) {
    if (w[a].p <= w[b].p) a = wi;
    else b = wi;
  }
  return [w[a], w[b]];
}

/** Firmware appends "!" to a stale feed's name in the same dimmed color. */
function feedName(feed: DeviceFeed, max?: number): string {
  const name = max ? feed.n.slice(0, max) : feed.n;
  return feed.st === 1 ? `${name}!` : name;
}

/** Firmware levelColor(): 2+ = crit, 1 = warn, else the theme's glow. */
function levelColor(spec: ThemeSpec, lv: DeviceFeed["lv"]): string {
  if (lv === "crit") return spec.crit;
  if (lv === "warn") return spec.warn;
  return spec.glow;
}

/** Portrait roster row (h42): name + worst on top, up to two labeled window bars below. */
function FeedRow({ feed, spec }: { feed: DeviceFeed; spec: ThemeSpec }) {
  const ghost = feed.g === 1;
  // A stale feed's numbers are last-known, not current — dimmed like the firmware.
  const muted = ghost || feed.st === 1;
  const color = muted ? spec.dim : levelColor(spec, feed.lv);
  return (
    <div className="px-1" style={{ height: 42 }}>
      <div className="flex items-baseline justify-between">
        <span
          className="font-[family-name:var(--font-chakra)] text-[12px] leading-none tracking-wider"
          style={{ color: muted ? spec.dim : spec.text }}
        >
          {feedName(feed)}
        </span>
        <span className="font-[family-name:var(--font-share)] text-[12px] leading-none" style={{ color }}>
          {feed.pd ?? (feed.w.length === 0 ? "--" : `${feed.p}%`)}
        </span>
      </div>
      {feed.w.length === 0 && (
        <div className="mt-[8px] text-[9px] leading-none" style={{ color: spec.dim }}>
          WAITING FOR FIRST READING
        </div>
      )}
      <div className="mt-[6px] flex gap-[8px]">
        {pickWindows(feed).map((w) => {
          const winColor = muted ? spec.dim : levelColor(spec, w.lv);
          return (
            <div key={w.k} className="flex-1">
              <div className="flex gap-[4px] text-[9px] leading-none">
                <span style={{ color: muted ? spec.dim : spec.accent }}>{w.k}</span>
                <span style={{ color: winColor }}>{w.d ?? w.p}</span>
              </div>
              <div className="mt-[2px] h-[5px] w-full" style={{ background: spec.panel }}>
                <div className="h-full" style={{ width: `${clamp(w.p, 0, 100)}%`, background: winColor }} />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/**
 * Landscape roster row (h28): name, then up to two labeled window clusters
 * (code + value over a bar) so the 5H vs W/M split reads inline.
 */
function WideFeedRow({ feed, spec, y }: { feed: DeviceFeed; spec: ThemeSpec; y: number }) {
  const ghost = feed.g === 1;
  const muted = ghost || feed.st === 1;
  const wins = pickWindows(feed);
  return (
    <div className="absolute" style={{ top: y, left: 0, height: 28, width: 320 }}>
      <span
        className="absolute font-[family-name:var(--font-chakra)] text-[12px] leading-none tracking-wider"
        style={{ left: 4, top: 3, color: muted ? spec.dim : spec.text }}
      >
        {feedName(feed, 14)}
      </span>
      {wins.length === 0 && (
        <span className="absolute text-[9px] leading-none" style={{ left: 128, top: 7, color: spec.dim }}>
          WAITING
        </span>
      )}
      {wins.map((w, j) => {
        const { left: cx, width: colW } = meterColumn(wins, j);
        const winColor = muted ? spec.dim : levelColor(spec, w.lv);
        return (
          <div key={w.k} className="absolute" style={{ left: cx, top: 0, width: colW, height: 28 }}>
            <span
              className="absolute text-[9px] leading-none"
              style={{ left: 0, top: 7, color: muted ? spec.dim : spec.accent }}
            >
              {w.k}
            </span>
            <span
              className="absolute font-[family-name:var(--font-share)] text-[12px] leading-none"
              style={{ right: 0, top: 3, color: winColor }}
            >
              {w.d ?? `${w.p}%`}
            </span>
            <div className="absolute h-[5px]" style={{ left: 0, top: 20, width: colW, background: spec.panel }}>
              <div className="h-full" style={{ width: `${clamp(w.p, 0, 100)}%`, background: winColor }} />
            </div>
          </div>
        );
      })}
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
      {feed.eta && feed.w.length !== 1 && (
        <span className="absolute text-[9px] leading-none" style={{ right: 4, top: 58, color: spec.warn }}>
          {feed.eta}
        </span>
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
        const color = ghost ? spec.dim : levelColor(spec, win.lv);
        const top = landscape ? 82 : 104;
        return (
          <div className="absolute" style={{ left: 12, top, width: w - 24 }}>
            <div className="absolute text-[12px] leading-none" style={{ top: 0, color: ghost ? spec.dim : spec.accent }}>{windowName(win.k)}</div>
            <div className="absolute text-[26px] leading-none tabular-nums" style={{ top: 24, color }}>{win.d ?? `${win.p}%`}</div>
            <div className="absolute text-[9px] leading-none" style={{ top: 54, color: spec.dim }}>{win.k === "BAL" ? "PREPAID LEFT" : feed.u === "usd" ? "SPENT" : "USED"}</div>
            <div className="absolute w-full h-[10px]" style={{ top: 72, background: spec.panel }}>
              <div className="h-full" style={{ width: `${clamp(win.p, 0, 100)}%`, background: color }} />
            </div>
            {win.k !== "BAL" && <div className="absolute text-[12px] leading-none" style={{ top: 96, color: ghost ? spec.dim : spec.text }}>RESET IN {resetDuration(win.r)}</div>}
          </div>
        );
      })() : feed.w.slice(0, 3).map((win, i) => {
        const color = ghost ? spec.dim : levelColor(spec, win.lv);
        const frac = usd ? `$${fmtQty(win.u)}/$${fmtQty(win.l)}` : `${fmtQty(win.u)}/${fmtQty(win.l)}`;
        const reset = win.k === "BAL" ? null : `RESET ${fmtDur(win.r)}`;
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
                {win.d ?? `${win.p}%`}
              </span>
              <div className="absolute h-[8px]" style={{ left: 4, top: 20, width: w - 8, background: spec.panel }}>
                <div className="h-full" style={{ width: `${clamp(win.p, 0, 100)}%`, background: color }} />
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
              {win.d ?? `${win.p}%`}
            </span>
            <div className="absolute h-[8px] w-[100px]" style={{ left: 0, top: 48, background: spec.panel }}>
              <div className="h-full" style={{ width: `${clamp(win.p, 0, 100)}%`, background: color }} />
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
  const maxRows = 6;

  const pages = devicePages(roster);
  const pageCount = roster.length === 0 ? 1 : pages.length;
  const totalScreens = pageCount + roster.length;
  const screen = ((screenIndex % totalScreens) + totalScreens) % totalScreens;

  const pageGroup = screen < pageCount ? pages[screen] ?? "ALL" : null;
  const pageFeeds =
    pageGroup === null
      ? []
      : roster.filter((f) => (pageGroup === "ALL" ? true : pageGroup === "A" ? f.pg === "A" : f.pg !== "A"));
  const detailFeed = pageGroup === null ? roster[screen - pageCount] : null;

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

      <header className="flex h-[22px] items-center justify-between px-1.5 text-[10px] tracking-[0.12em]">
        <span className="font-[family-name:var(--font-chakra)]" style={{ color: spec.glow }}>
          {payload?.hdr || "USAGE MONITOR"}
        </span>
        <ServerClock time={payload?.t} color={spec.text} />
      </header>
      <div className="h-px" style={{ background: spec.line }} />

      {status === "error" ? (
        <div
          className="flex flex-col items-center justify-center px-6 text-center"
          style={{ height: scrH - 23 - 24 }}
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
          style={{ height: scrH - 23 - 24 }}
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
          style={{ height: scrH - 23 - 24 }}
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
      ) : (
        <>
          <div className="flex h-[16px] items-center justify-between px-1 text-[9px] tracking-[0.2em]">
            <span style={{ color: spec.accent }}>{PAGE_TITLE[pageGroup ?? "ALL"]}</span>
            {/* Landscape rows label every window inline; the header only applies to the portrait worst-value column. */}
            {!landscape && <span style={{ color: spec.dim }}>WORST</span>}
          </div>
          {landscape ? (
            <div className="absolute inset-x-0" style={{ top: 0, height: scrH }}>
              {pageFeeds.slice(0, maxRows).map((feed, i) => (
                <WideFeedRow key={feed.id} feed={feed} spec={spec} y={40 + i * 28} />
              ))}
            </div>
          ) : (
            <div className="mt-0.5">
              {pageFeeds.slice(0, maxRows).map((feed) => (
                <FeedRow key={feed.id} feed={feed} spec={spec} />
              ))}
            </div>
          )}
          {pageFeeds.length > maxRows && (
            <div
              className="absolute right-1 text-[9px]"
              style={{ top: landscape ? 209 : 286, color: spec.dim }}
            >
              +{pageFeeds.length - maxRows} MORE
            </div>
          )}
        </>
      )}

      <footer
        className="absolute right-0 bottom-0 left-0 flex h-[24px] items-center justify-between px-1.5 text-[9px] tracking-[0.14em]"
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
