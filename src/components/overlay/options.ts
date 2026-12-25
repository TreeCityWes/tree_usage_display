/**
 * What an overlay URL can say. Pure, so the page, the studio and the tests read
 * it the same way. Every option is forgiving: a stream must never show an error
 * because of a typo, so an unknown value is simply the default.
 */

import { contrastRatio } from "@/lib/contrast";
import { findThemePreset, THEME_ROLES, themeFromWire, type ThemeSpec } from "@/lib/theme";
import type { DeviceFeed } from "@/lib/types";
import { mixHex, inkOn, uiTheme } from "@/lib/ui-theme";

export const LAYOUTS = ["bar", "rail", "corner", "ticker", "meter"] as const;
export type Layout = (typeof LAYOUTS)[number];
export const BACKGROUNDS = ["transparent", "soft", "solid"] as const;
export type Background = (typeof BACKGROUNDS)[number];
/** `auto` follows the computer's reduced-motion setting, which OBS passes on. */
export const MOTIONS = ["auto", "full", "off"] as const;
export type MotionMode = (typeof MOTIONS)[number];

/**
 * The canvas the margins are for. Layouts are drawn for 1080p and grow with the
 * canvas, so an overlay covers the same share of a 1440p picture. "off" is for a
 * source cropped to the overlay: no margins, no growth.
 */
export const CANVASES = {
  "1080": { w: 1920, h: 1080, k: 1 },
  "1440": { w: 2560, h: 1440, k: 4 / 3 },
  "2160": { w: 3840, h: 2160, k: 2 },
} as const;
export type Canvas = keyof typeof CANVASES;
export type Safe = Canvas | "off";
/** Distance from the canvas edge at 1080p. */
export const SAFE_MARGIN = 40;
/** Room a cropped source keeps around the overlay, for the outline on the text. */
export const CROP_PAD = 6;

export type Align = "top" | "bottom" | `${"top" | "bottom"}-${"left" | "right"}` | "left" | "right" | "center";
const CORNERS: readonly Align[] = ["top-left", "top-right", "bottom-left", "bottom-right"];
/** Where each layout may sit; the first is its default. */
export const ALIGNS: Record<Layout, readonly Align[]> = {
  bar: ["bottom", "top"],
  rail: ["right", "left", "top-left", "top-right", "bottom-left", "bottom-right"],
  corner: ["bottom-right", "bottom-left", "top-right", "top-left"],
  ticker: ["bottom", "top"],
  meter: ["bottom-left", ...CORNERS.filter((a) => a !== "bottom-left"), "left", "right", "center"],
};

/** Seconds each feed gets: a turn on `corner` and `meter`, the pace of `ticker`. 0 = no turns. */
export const ROTATE_DEFAULT: Record<Layout, number> = { bar: 0, rail: 0, corner: 8, ticker: 8, meter: 0 };
export const ROTATE_MIN = 3;
export const ROTATE_MAX = 120;
export const SCALE_MIN = 0.5;
export const SCALE_MAX = 3;
export const FEEDS_MAX = 8;

export type OverlayOptions = {
  layout: Layout;
  /** A palette key, nine roles as `rrggbb-rrggbb-...`, or "" for the display's own palette. */
  theme: string;
  /** Feed ids in order; empty = every subscription on the display, in its order. */
  feeds: string[];
  scale: number;
  align: Align;
  bg: Background;
  names: boolean;
  rotate: number;
  safe: Safe;
  alerts: boolean;
  motion: MotionMode;
};

export function defaultOptions(layout: Layout = "bar"): OverlayOptions {
  return {
    layout,
    theme: "",
    feeds: [],
    scale: 1,
    align: ALIGNS[layout][0],
    bg: "soft",
    names: true,
    rotate: ROTATE_DEFAULT[layout],
    safe: "1080",
    alerts: true,
    motion: "auto",
  };
}

const pick = <T extends string>(value: string | undefined, allowed: readonly T[], fallback: T): T =>
  allowed.includes(value as T) ? (value as T) : fallback;

function flag(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined || value === "") return fallback;
  return !["0", "off", "no", "false"].includes(value);
}

function number(value: string | undefined, min: number, max: number, fallback: number): number {
  if (value === undefined || value.trim() === "") return fallback;
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}

const PALETTE_PARAM = /^[0-9a-f]{6}(-[0-9a-f]{6}){8}$/;

/** A palette as one URL value: its nine roles in wire order. */
export function paletteParam(roles: Pick<ThemeSpec, (typeof THEME_ROLES)[number]>): string {
  return THEME_ROLES.map((role) => roles[role].slice(1).toLowerCase()).join("-");
}

type Params = Record<string, string | string[] | undefined>;

export function parseOptions(params: Params): OverlayOptions {
  const get = (key: string) => {
    const v = params[key];
    return (Array.isArray(v) ? v[0] : v)?.trim().toLowerCase();
  };
  const base = defaultOptions(pick(get("layout"), LAYOUTS, "bar"));
  const theme = get("theme") ?? "";
  const rotate = get("rotate");
  const seconds = number(rotate, 0, ROTATE_MAX, base.rotate);
  // Feed ids are compared as they are stored, so their case is kept.
  const raw = params.feeds;
  const feeds = (Array.isArray(raw) ? raw.join(",") : (raw ?? "")).split(",").map((id) => id.trim()).filter(Boolean);
  return {
    ...base,
    theme: findThemePreset(theme) || PALETTE_PARAM.test(theme) ? theme : "",
    feeds: [...new Set(feeds)].slice(0, FEEDS_MAX),
    scale: number(get("scale"), SCALE_MIN, SCALE_MAX, 1),
    align: pick(get("align"), ALIGNS[base.layout], base.align),
    bg: pick(get("bg"), BACKGROUNDS, base.bg),
    names: flag(get("names"), true),
    rotate: rotate === "off" ? 0 : seconds === 0 ? 0 : Math.max(ROTATE_MIN, seconds),
    safe: pick(get("safe"), ["1080", "1440", "2160", "off"] as const, "1080"),
    alerts: flag(get("alerts"), true),
    motion: pick(get("motion"), MOTIONS, "auto"),
  };
}

/** The shortest query that parses back to `options`: defaults are left out, the layout never is. */
export function buildQuery(options: OverlayOptions): string {
  const base = defaultOptions(options.layout);
  const parts = [`layout=${options.layout}`];
  const add = (key: keyof OverlayOptions, value: string) => {
    if (String(options[key]) !== String(base[key])) parts.push(`${key}=${value}`);
  };
  add("theme", options.theme);
  add("feeds", options.feeds.map(encodeURIComponent).join(","));
  add("scale", String(options.scale));
  add("align", options.align);
  add("bg", options.bg);
  add("names", options.names ? "on" : "off");
  add("rotate", options.rotate ? String(options.rotate) : "off");
  add("safe", options.safe);
  add("alerts", options.alerts ? "on" : "off");
  add("motion", options.motion);
  return parts.join("&");
}

/** Everything is drawn in 1080p pixels and zoomed by this. */
export function zoomOf(options: Pick<OverlayOptions, "scale" | "safe">): number {
  return options.scale * (options.safe === "off" ? 1 : CANVASES[options.safe].k);
}

const RAIL_HEAD = 32;
const RAIL_ROW = 49;
const RAIL_GAP = 24;

/**
 * The zoom a stage really uses. A rail with more windows than the picture is
 * tall shrinks to fit; a cropped source is sized to its rail instead.
 */
export function stageZoom(options: Pick<OverlayOptions, "layout" | "scale" | "safe">, windowCounts: readonly number[]): number {
  const zoom = zoomOf(options);
  if (options.layout !== "rail" || options.safe === "off") return zoom;
  const height = windowCounts.reduce((sum, n) => sum + RAIL_HEAD + n * RAIL_ROW + RAIL_GAP, 2 * SAFE_MARGIN + RAIL_GAP);
  return Math.min(zoom, CANVASES[options.safe].h / height);
}

/** The source size to type into OBS when the source is cropped to an overlay `box` of 1080p pixels. */
export function croppedSource(box: { w: number; h: number }, zoom: number): { w: number; h: number } {
  return { w: Math.ceil((box.w + 2 * CROP_PAD) * zoom), h: Math.ceil((box.h + 2 * CROP_PAD) * zoom) };
}

/**
 * The feeds to draw. Without a list: the display's subscriptions, minus the ones
 * it only tracks. API feeds appear only when they are asked for by id. The demo
 * story plays on feeds of its own, so it is shown whole when none of it matches.
 */
export function pickFeeds(roster: readonly DeviceFeed[], ids: readonly string[], demo = false): DeviceFeed[] {
  const picked = ids.length === 0 ? roster.filter((f) => f.pg !== "A" && f.g !== 1) : ids.flatMap((id) => roster.find((f) => f.id === id) ?? []);
  return demo && picked.length === 0 ? [...roster] : picked;
}

export type OverlayPalette = {
  text: string;
  quiet: string;
  ok: string;
  warn: string;
  crit: string;
  /** The outline around text that sits straight on the video. */
  key: string;
  well: string;
  line: string;
  unlit: string;
  /** The dark segments behind a number: fainter than an unlit cell, or 41 reads as 48 on a stream. */
  ghost: string;
  plate: string;
};

/** The palette to draw with: the option's, or the display's own from the payload. */
export function overlayPalette(theme: string, wire: string | undefined): OverlayPalette {
  const spec = PALETTE_PARAM.test(theme) ? themeFromWire(theme.replaceAll("-", " ")) : (findThemePreset(theme) ?? themeFromWire(wire));
  const { tokens, light } = uiTheme(spec);
  const surfaces = [tokens.bg, tokens.panel, tokens.well];
  // Unlit marks have to stay well below the lit ones and still show that a scale is there.
  const unlit = mixHex(tokens.well, contrastRatio(tokens.line, tokens.well) > 1.15 ? tokens.line : tokens.dim, light ? 0.55 : 0.7);
  return {
    text: tokens["ink-text"],
    quiet: inkOn(tokens.dim, surfaces, tokens["ink-text"], 6),
    ok: tokens["ink-glow"],
    warn: tokens["ink-warn"],
    crit: tokens["ink-crit"],
    key: tokens.bg,
    well: tokens.well,
    line: tokens.line,
    unlit,
    ghost: mixHex(tokens.well, unlit, 0.3),
    plate: tokens.panel,
  };
}
