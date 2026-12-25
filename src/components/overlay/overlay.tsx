"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type Ref } from "react";
import { Dial, Digits, type GlyphInk } from "@/components/glyphs";
import { Icon } from "@/components/ui/icon";
import { useMotion, type MotionEntry, type MotionOptions } from "@/components/use-motion";
import { levelIndex, LEVELS, TWEEN_MS, type Sample } from "@/lib/motion";
import { BAR_CELLS, digitLayout, litCount } from "@/lib/segments";
import { isIdle } from "@/lib/tile-layout";
import type { DevicePayload, DeviceWindow } from "@/lib/types";
import { CROP_PAD, overlayPalette, pickFeeds, SAFE_MARGIN, stageZoom, type OverlayOptions, type OverlayPalette } from "./options";
import { callouts, readFeed, windowLabel, type Callout, type Reading } from "./reading";
import styles from "./overlay.module.css";

/** How long a callout stays up. */
export const CALLOUT_MS = 8000;

type Ctx = { palette: OverlayPalette; options: OverlayOptions; motion: MotionOptions; notes: ReadonlyMap<string, Callout> };
type FeedProps = { reading: Reading; ctx: Ctx };

const REDUCED = "(prefers-reduced-motion: reduce)";
function useReducedMotion(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const mq = window.matchMedia(REDUCED);
      mq.addEventListener("change", onChange);
      return () => mq.removeEventListener("change", onChange);
    },
    () => window.matchMedia(REDUCED).matches,
    () => false,
  );
}

const NO_NOTES: ReadonlyMap<string, Callout> = new Map();

/** Callouts between consecutive payloads, by feed id. They appear as the needle lands and leave by themselves. */
function useCallouts(payload: DevicePayload | null, live: boolean, enabled: boolean, run: number): ReadonlyMap<string, Callout> {
  const [active, setActive] = useState(NO_NOTES);
  const last = useRef<{ payload: DevicePayload; run: number } | null>(null);
  const timers = useRef(new Set<number>());

  useEffect(() => {
    if (!payload || !live) return;
    const prev = last.current;
    last.current = { payload, run };
    const later = (ms: number, fn: () => void) => {
      const id = window.setTimeout(() => {
        timers.current.delete(id);
        fn();
      }, ms);
      timers.current.add(id);
    };
    if (prev && prev.run !== run) {
      timers.current.forEach((id) => window.clearTimeout(id));
      timers.current.clear();
      later(0, () => setActive(NO_NOTES));
    }
    if (!enabled || prev?.run !== run) return;
    for (const note of callouts(prev.payload, payload)) {
      later(TWEEN_MS, () => setActive((m) => new Map(m).set(note.feedId, note)));
      later(TWEEN_MS + CALLOUT_MS, () =>
        setActive((m) => {
          if (m.get(note.feedId) !== note) return m;
          const next = new Map(m);
          next.delete(note.feedId);
          return next;
        }),
      );
    }
  }, [payload, live, enabled, run]);

  useEffect(() => {
    const pending = timers.current;
    return () => pending.forEach((id) => window.clearTimeout(id));
  }, []);

  return enabled ? active : NO_NOTES;
}

/** Whose turn it is. A feed with a callout takes the turn until the callout leaves. */
function useTurn(count: number, seconds: number, called: number): number {
  const [turn, setTurn] = useState(0);
  const [from, setFrom] = useState(-1);
  // Carry on from the feed that was called, not from where the rotation had been.
  if (called !== from) {
    setFrom(called);
    if (called >= 0) setTurn(called);
  }
  const held = called >= 0;
  useEffect(() => {
    if (seconds <= 0 || count < 2 || held) return;
    const id = window.setInterval(() => setTurn((t) => t + 1), seconds * 1000);
    return () => window.clearInterval(id);
  }, [count, seconds, held]);
  return count ? turn % count : 0;
}

function entryOf(r: Reading, w: DeviceWindow, kind: "dial" | "bar"): MotionEntry {
  return { key: `${r.id}:${w.k}:${r.wa}:${r.ca}:${r.muted ? 1 : 0}`, kind, target: w.p, wa: r.wa, ca: r.ca, muted: r.muted };
}

/** Every window's animated value, sampled once per feed. */
function useSamples(r: Reading, ctx: Ctx, kind: "dial" | "bar" = "bar") {
  const windows = useMemo(() => (r.main ? [r.main, ...r.others] : r.others).filter((w) => !isIdle(w)), [r]);
  const sample = useMotion(
    windows.map((w) => entryOf(r, w, kind)),
    ctx.motion,
  );
  return (w: DeviceWindow) => {
    const s = sample(entryOf(r, w, kind));
    // The forecast can put a limit in amber or red before its marks do, as on every other screen.
    const own = LEVELS.indexOf(w.lv);
    return s && own > levelIndex(w.p, r.wa, r.ca) && own > s.level ? { ...s, level: own as Sample["level"] } : s;
  };
}

/** Glyph colours: the needle is always the text colour, and old numbers carry no level. */
function inkOf(p: OverlayPalette, muted: boolean, s?: Sample): GlyphInk {
  const level = muted ? p.quiet : [p.ok, p.warn, p.crit][s?.level ?? 0];
  const flash = s?.ink === "text" ? p.text : s?.ink === "off" ? p.unlit : null;
  return {
    level: flash ?? level,
    needle: flash ?? (muted ? p.quiet : p.text),
    unlit: p.unlit,
    suffix: p.quiet,
    warnTick: muted ? p.quiet : p.warn,
    critTick: muted ? p.quiet : p.crit,
    ghost: s ? p.ghost : null,
  };
}

/** A seven-segment number in its own dark (or light) window, which is what keeps it readable over any picture. */
function Led({ sample, h, ctx, muted, bare }: { sample?: Sample; h: number; ctx: Ctx; muted: boolean; bare?: boolean }) {
  const value = sample ? sample.value : null;
  const { w } = digitLayout(value, h, sample?.minCells);
  return (
    <span className={bare ? styles.ledBare : styles.led}>
      <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true">
        <Digits cx={w / 2} cy={h / 2} h={h} value={value} minCells={sample?.minCells} ink={inkOf(ctx.palette, muted, sample)} />
      </svg>
    </span>
  );
}

/** The twenty cells, stretched to whatever width there is, with a tick at each threshold. */
function Cells({ reading: r, sample, ctx, h }: { reading: Reading; sample?: Sample; ctx: Ctx; h: number }) {
  const ink = inkOf(ctx.palette, r.muted, sample);
  const lit = sample ? litCount(sample.shown, BAR_CELLS) : 0;
  return (
    <span className={styles.cells} style={{ height: h }} aria-hidden="true">
      {Array.from({ length: BAR_CELLS }, (_, i) => (
        <i key={i} style={{ background: i >= lit ? ink.unlit : i === lit - 1 ? ink.needle : ink.level }} />
      ))}
      <b style={{ left: `${r.wa}%`, background: ink.warnTick }} />
      <b style={{ left: `${r.ca}%`, background: ink.critTick }} />
    </span>
  );
}

const LEVEL_WORD = { ok: "", warn: "high", crit: "nearly out" } as const;

/** The mark beside the name. Its shape says the level, so colour is never the only sign. */
function Mark({ reading: r, size }: { reading: Reading; size: number }) {
  if (r.muted) return <Icon name="stale" size={size} strokeWidth={2} className={styles.mark} title="Old reading" />;
  if (r.level === "ok") return null;
  return <Icon name={r.level} size={size} strokeWidth={2} className={styles.mark} data-level={r.level} title={LEVEL_WORD[r.level]} />;
}

function Name({ reading: r, ctx, size = 20 }: FeedProps & { size?: number }) {
  return (
    <span className={styles.name}>
      <span className={styles.nameText}>{ctx.options.names ? r.name : r.main ? windowLabel(r.main.k) : ""}</span>
      <Mark reading={r} size={size} />
    </span>
  );
}

/** The line that normally says when the plan resets, and for a few seconds what just happened. */
function Note({ reading: r, ctx, text = r.codedNote }: FeedProps & { text?: string }) {
  const note = ctx.notes.get(r.id);
  if (note) {
    return (
      <span key={note.text} className={styles.callout} data-kind={note.kind}>
        <Icon name={note.kind === "reset" ? "refresh" : note.kind} size={18} strokeWidth={2} />
        {note.text}
      </span>
    );
  }
  return <span className={styles.note}>{text}</span>;
}

const short = (w: DeviceWindow) => (isIdle(w) ? `${w.k} idle` : `${w.k} ${Math.round(w.p)}%`);
const spoken = (r: Reading) =>
  [r.name, r.main && `${windowLabel(r.main.k)} ${Math.round(r.main.p)}% used`, r.muted ? "" : LEVEL_WORD[r.level], r.note].filter(Boolean).join(", ");

const feedAttrs = (r: Reading, ctx: Ctx) => ({
  role: "group",
  "aria-label": spoken(r),
  "data-feed": r.id,
  "data-called": ctx.notes.get(r.id)?.kind,
});

// ---------------------------------------------------------------- layouts

/** Lower third: one cell per plan, across the picture. */
function BarCell({ reading: r, ctx, crowded }: FeedProps & { crowded: boolean }) {
  const sample = useSamples(r, ctx);
  const main = r.main && sample(r.main);
  return (
    <div className={`${styles.barCell} ${styles.plate}`} {...feedAttrs(r, ctx)}>
      <div className={styles.barHead}>
        <Name reading={r} ctx={ctx} />
        <Cells reading={r} sample={main} ctx={ctx} h={12} />
      </div>
      <Led sample={main} h={44} ctx={ctx} muted={r.muted} />
      <div className={styles.barFoot}>
        <Note reading={r} ctx={ctx} />
        {!(crowded && ctx.notes.has(r.id)) && <span className={styles.others}>{r.others.slice(0, crowded ? 1 : 2).map(short).join("  ")}</span>}
      </div>
    </div>
  );
}

/** One window as a strip of display: code, cells, number. */
function Strip({ reading: r, window: w, sample, ctx }: FeedProps & { window: DeviceWindow; sample?: Sample }) {
  return (
    <div className={styles.strip}>
      <span className={styles.code}>{w.k}</span>
      <Cells reading={r} sample={sample} ctx={ctx} h={12} />
      {isIdle(w) ? <span className={styles.idle}>idle</span> : <Led sample={sample} h={24} ctx={ctx} muted={r.muted} bare />}
    </div>
  );
}

/** Side rack: every window of every plan. */
function RailFeed({ reading: r, ctx }: FeedProps) {
  const sample = useSamples(r, ctx);
  // In the order the provider lists them, so rows never trade places when one overtakes another.
  const windows = [...(r.main ? [r.main] : []), ...r.others].sort((a, b) => order(a.k) - order(b.k));
  return (
    <div className={styles.railFeed} {...feedAttrs(r, ctx)}>
      <div className={styles.railHead}>
        <Name reading={r} ctx={ctx} />
        <Note reading={r} ctx={ctx} />
      </div>
      {windows.map((w) => (
        <Strip key={w.k} reading={r} window={w} sample={isIdle(w) ? undefined : sample(w)} ctx={ctx} />
      ))}
    </div>
  );
}
const order = (code: string) => {
  const i = ["H", "5H", "D", "W", "M", "BAL"].indexOf(code);
  return i < 0 ? 9 : i;
};

/** One plan at a time in a small card. */
function CornerCard({ reading: r, ctx, shown }: FeedProps & { shown: boolean }) {
  const sample = useSamples(r, ctx);
  const main = r.main && sample(r.main);
  return (
    <div className={`${styles.cornerCard} ${styles.turn}`} data-shown={shown} aria-hidden={!shown} {...feedAttrs(r, ctx)}>
      <Led sample={main} h={76} ctx={ctx} muted={r.muted} />
      <div className={styles.cornerText}>
        <Name reading={r} ctx={ctx} size={24} />
        <span className={styles.note}>
          {[r.main && windowLabel(r.main.k), ...r.others.slice(0, 2).map(short)].filter(Boolean).join("  ")}
        </span>
        <Note reading={r} ctx={ctx} text={r.note} />
      </div>
      <Cells reading={r} sample={main} ctx={ctx} h={14} />
    </div>
  );
}

function Turns({ readings, active }: { readings: Reading[]; active: number }) {
  if (readings.length < 2) return null;
  return (
    <div className={styles.turns} aria-hidden="true">
      {readings.map((r, i) => (
        <i key={r.id} data-on={i === active} data-level={r.muted ? undefined : r.level} />
      ))}
    </div>
  );
}

function Corner({ readings, ctx }: { readings: Reading[]; ctx: Ctx }) {
  const active = useTurn(readings.length, ctx.options.rotate, calledIndex(readings, ctx));
  return (
    <div className={`${styles.corner} ${styles.plate}`}>
      <div className={styles.stack}>
        {readings.map((r, i) => (
          <CornerCard key={r.id} reading={r} ctx={ctx} shown={i === active} />
        ))}
      </div>
      <Turns readings={readings} active={active} />
    </div>
  );
}
const calledIndex = (readings: Reading[], ctx: Ctx) => readings.findIndex((r) => ctx.notes.has(r.id));

/** The big gauge. */
const METER = { size: 420, r: 184, ir: 152 };
function MeterDial({ reading: r, ctx, shown }: FeedProps & { shown: boolean }) {
  const sample = useSamples(r, ctx, "dial");
  const main = r.main && sample(r.main);
  const ink = inkOf(ctx.palette, r.muted, main);
  const c = METER.size / 2;
  const h = main && main.minCells > 2 ? 92 : 122;
  return (
    <div className={`${styles.meterFeed} ${styles.turn}`} data-shown={shown} aria-hidden={!shown} {...feedAttrs(r, ctx)}>
      <div className={styles.disc} style={{ width: METER.size, height: METER.size }}>
        <svg width={METER.size} height={METER.size} viewBox={`0 0 ${METER.size} ${METER.size}`} aria-hidden="true">
          <Dial cx={c} cy={c} r={METER.r} ir={METER.ir} pct={main?.shown ?? 0} wa={r.wa} ca={r.ca} ink={ink} waiting={!main} />
          <Digits cx={c} cy={c - 4} h={h} value={main ? main.value : null} minCells={main?.minCells} ink={ink} />
        </svg>
        <span className={styles.dialTop}>{r.main ? windowLabel(r.main.k) : ""}</span>
        {ctx.options.names && (
          <span className={styles.dialName}>
            <Name reading={r} ctx={ctx} size={24} />
          </span>
        )}
      </div>
      <div className={styles.meterFoot}>
        <Note reading={r} ctx={ctx} text={r.eta ?? r.note} />
        {r.others.length > 0 && <span className={styles.note}>{r.others.slice(0, 2).map(short).join("  ")}</span>}
      </div>
    </div>
  );
}

/** `value` once it has held for `ms`. */
function useSettled(value: string, ms: number): string {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const id = window.setTimeout(() => setSettled(value), ms);
    return () => window.clearTimeout(id);
  }, [value, ms]);
  return settled;
}

function Meter({ readings, ctx }: { readings: Reading[]; ctx: Ctx }) {
  const { rotate, feeds } = ctx.options;
  const called = calledIndex(readings, ctx);
  const turn = useTurn(readings.length, rotate, called);
  // Without turns: the feed that was asked for, or the one closest to its limit. It gives way slowly, so
  // the feed that just reset is still there when its callout arrives.
  const fullest = readings.reduce((best, r) => ((r.main?.p ?? -1) > (best.main?.p ?? -1) ? r : best));
  const settled = useSettled((feeds.length ? readings[0] : fullest).id, 1500);
  const chosen = readings.findIndex((r) => r.id === settled);
  const active = rotate > 0 ? turn : called >= 0 && feeds.length === 0 ? called : Math.max(0, chosen);
  return (
    <div className={`${styles.meter} ${styles.plate}`}>
      <div className={styles.stack}>
        {readings.map((r, i) => (
          <MeterDial key={r.id} reading={r} ctx={ctx} shown={i === active} />
        ))}
      </div>
      {rotate > 0 && <Turns readings={readings} active={active} />}
    </div>
  );
}

/** One plan passing by on the ticker. */
function TickerItem({ reading: r, ctx }: FeedProps) {
  const sample = useSamples(r, ctx);
  const main = r.main && sample(r.main);
  return (
    <div className={styles.tickerItem} {...feedAttrs(r, ctx)}>
      <Name reading={r} ctx={ctx} size={22} />
      <Led sample={main} h={30} ctx={ctx} muted={r.muted} />
      <Note reading={r} ctx={ctx} />
      {!r.muted && r.others.slice(0, 2).map((w) => (
        <span key={w.k} className={styles.note}>
          {short(w)}
        </span>
      ))}
    </div>
  );
}

/**
 * The strip scrolls as one compositor transform. When the content's width
 * changes, the animation is rebuilt at the same pixel, so nothing jumps.
 */
function Ticker({ readings, ctx }: { readings: Reading[]; ctx: Ctx }) {
  const track = useRef<HTMLDivElement>(null);
  const run = useRef<{ animation: Animation; width: number; ms: number } | null>(null);
  const [copies, setCopies] = useState(2);
  const still = ctx.motion.snap;
  const pace = ctx.options.rotate || 8;
  const count = readings.length;

  useLayoutEffect(() => {
    const el = track.current;
    const first = el?.firstElementChild as HTMLElement | null;
    if (!el || !first) return;
    const fit = () => {
      const width = first.offsetWidth;
      const room = el.parentElement!.offsetWidth;
      if (!width || !room) return;
      setCopies(still ? 1 : Math.min(8, Math.ceil(room / width) + 1));
      const ms = count * pace * 1000;
      const now = run.current;
      if (still || (now && now.width === width && now.ms === ms)) return;
      const done = now ? ((Number(now.animation.currentTime ?? 0) % now.ms) / now.ms) * now.width : 0;
      now?.animation.cancel();
      const animation = el.animate([{ transform: "translateX(0)" }, { transform: `translateX(${-width}px)` }], { duration: ms, iterations: Infinity });
      animation.currentTime = (Math.min(done, width) / width) * ms;
      run.current = { animation, width, ms };
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(first);
    observer.observe(el.parentElement!);
    return () => observer.disconnect();
  }, [count, pace, still]);

  useEffect(
    () => () => {
      run.current?.animation.cancel();
      run.current = null;
    },
    [still],
  );

  return (
    <div className={`${styles.ticker} ${styles.plate}`} data-still={still}>
      <div ref={track} className={styles.track}>
        {Array.from({ length: still ? 1 : copies }, (_, i) => (
          <div key={i} className={styles.pass} aria-hidden={i > 0}>
            {readings.map((r) => (
              <TickerItem key={r.id} reading={r} ctx={ctx} />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- stage

export type OverlayProps = {
  payload: DevicePayload | null;
  /** False when the server stopped answering: the numbers stay, marked old. */
  live: boolean;
  options: OverlayOptions;
  /** Changes when the numbers come from somewhere else, so the jump raises no callout (the studio's test). */
  run?: number;
  /** The overlay's own box, for measuring. */
  boxRef?: Ref<HTMLDivElement>;
};

/** Fills its parent, which is the canvas (or the cropped source). Draws nothing at all until there is something to say. */
export function Overlay({ payload, live, options, run = 0, boxRef }: OverlayProps) {
  const reduced = useReducedMotion();
  const still = options.motion === "off" || (options.motion === "auto" && reduced);
  const wire = payload?.ph ?? payload?.th;
  const palette = useMemo(() => overlayPalette(options.theme, wire), [options.theme, wire]);
  const notes = useCallouts(payload, live, options.alerts, run);
  const motion = useMemo<MotionOptions>(() => ({ snap: still || !live, selfTest: false, startAt: null }), [still, live]);
  const readings = useMemo(() => {
    if (!payload) return [];
    const link = { offline: !live, readAt: payload.t, demo: payload.demo === 1 };
    return pickFeeds(payload.f, options.feeds, link.demo).map((f) => readFeed(f, link));
  }, [payload, live, options.feeds]);
  if (readings.length === 0) return null;

  const { layout, align, bg, safe } = options;
  const ctx: Ctx = { palette, options, notes, motion };
  const vars = Object.fromEntries(Object.entries(palette).map(([k, v]) => [`--o-${k}`, v]));
  const margin = safe === "off" ? (layout === "ticker" ? 0 : CROP_PAD) : SAFE_MARGIN;
  return (
    <div
      className={styles.stage}
      data-layout={layout}
      data-align={align}
      data-bg={bg}
      data-still={still}
      style={{ ...vars, zoom: stageZoom(options, readings.map((r) => r.others.length + (r.main ? 1 : 0))), "--o-margin": `${margin}px`, "--o-side": layout === "ticker" ? "0px" : `${margin}px` } as CSSProperties}
    >
      <div ref={boxRef} className={styles.box}>
        {layout === "bar" && (
          <div className={styles.bar}>
            {readings.map((r) => (
              <BarCell key={r.id} reading={r} ctx={ctx} crowded={readings.length > 4} />
            ))}
          </div>
        )}
        {layout === "rail" && (
          <div className={`${styles.rail} ${styles.plate}`}>
            {readings.map((r) => (
              <RailFeed key={r.id} reading={r} ctx={ctx} />
            ))}
          </div>
        )}
        {layout === "corner" && <Corner readings={readings} ctx={ctx} />}
        {layout === "ticker" && <Ticker readings={readings} ctx={ctx} />}
        {layout === "meter" && <Meter readings={readings} ctx={ctx} />}
      </div>
    </div>
  );
}

