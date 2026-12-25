/**
 * What one phone shows and how, when that differs from the server's settings.
 *
 * Three places can say, strongest first: the address (`/display?face=halo`),
 * this phone's own choice (localStorage), and the server's payload. Pure, so
 * every rule is testable; an unknown value is ignored, never an error, because
 * a typo must not leave a blank screen on a stand.
 *
 *   ?face=   a face key (src/lib/faces.ts)
 *   ?theme=  a palette key, or `server` for the server's palette
 *   ?feeds=  feed ids in the order to show them, `claude,codex`
 *   ?rotate= seconds each plan stays up before the next one; `off` or 0 for none
 *   ?chrome= `off` hides the header and the footer, `on` shows them
 */

import { findFace, isValidFaceKey } from "@/lib/faces";
import { COLORWAYS, faceColorways, findThemePreset, screenTheme, themeFromWire, themeWireHex, type ThemeSpec } from "@/lib/theme";
import type { DeviceFeed, DevicePayload } from "@/lib/types";

/** The palette key for "whatever the server is set to". */
export const SERVER_THEME = "server";
export const ROTATE_MIN_S = 5;
export const ROTATE_MAX_S = 3600;
const FEEDS_MAX = 8;
/** A feed id is never longer; anything past this is noise in an address. */
const ID_MAX = 64;

export type PhoneLook = {
  face?: string;
  theme?: string;
  /** Feed ids, in order. */
  feeds?: string[];
  /** Seconds per plan; 0 is an explicit "do not rotate". */
  rotate?: number;
  chrome?: "on" | "off";
};

/** Keeps what is valid, whatever it came from. */
export function cleanLook(raw: unknown): PhoneLook {
  if (!raw || typeof raw !== "object") return {};
  const { face, theme, feeds, rotate, chrome } = raw as Record<string, unknown>;
  const look: PhoneLook = {};
  if (typeof face === "string" && isValidFaceKey(face)) look.face = face;
  if (typeof theme === "string" && (theme === SERVER_THEME || findThemePreset(theme))) look.theme = theme;
  if (Array.isArray(feeds)) {
    const ids = feeds.filter((id): id is string => typeof id === "string" && id.length > 0 && id.length <= ID_MAX);
    if (ids.length > 0) look.feeds = [...new Set(ids)].slice(0, FEEDS_MAX);
  }
  if (typeof rotate === "number" && Number.isFinite(rotate) && rotate >= 0) {
    look.rotate = rotate === 0 ? 0 : Math.min(ROTATE_MAX_S, Math.max(ROTATE_MIN_S, Math.round(rotate)));
  }
  if (chrome === "on" || chrome === "off") look.chrome = chrome;
  return look;
}

/** The look in an address's query string. */
export function lookFromQuery(search: string): PhoneLook {
  const params = new URLSearchParams(search);
  const word = (key: string) => params.get(key)?.trim().toLowerCase() || undefined;
  const rotate = word("rotate");
  const chrome = word("chrome");
  return cleanLook({
    face: word("face"),
    theme: word("theme"),
    // Ids are compared as they are stored, so their case is kept.
    feeds: params.get("feeds")?.split(",").map((id) => id.trim()),
    rotate: rotate === undefined ? undefined : rotate === "off" ? 0 : Number(rotate),
    chrome: chrome === "0" || chrome === "none" ? "off" : chrome,
  });
}

/** The look this phone remembered. */
export function lookFromStorage(raw: string | null): PhoneLook {
  if (!raw) return {};
  try {
    return cleanLook(JSON.parse(raw));
  } catch {
    return {};
  }
}

/** What to remember, or null when nothing differs from the server. */
export function lookToStorage(look: PhoneLook): string | null {
  const clean = cleanLook(look);
  return Object.keys(clean).length > 0 ? JSON.stringify(clean) : null;
}

/** The address over the phone's choice. A palette belongs to its face, so an address that names only a face drops the palette picked for another one. */
export function mergeLooks(stored: PhoneLook, address: PhoneLook): PhoneLook {
  const merged = { ...stored, ...address };
  if (address.face !== undefined && address.theme === undefined && address.face !== stored.face) delete merged.theme;
  return merged;
}

type ServerLook = Pick<DevicePayload, "fc" | "th" | "ph"> | null | undefined;

export const serverFace = (server: ServerLook): string => findFace(server?.fc).key;

/** The server's palette as `face` would draw it. The payload has only colours, so one that is made for another face is looked up by them. */
function serverSpec(server: ServerLook, face: string): ThemeSpec {
  const spec = themeFromWire(server?.ph ?? server?.th);
  if (face === serverFace(server)) return spec;
  const wire = themeWireHex(spec);
  const own = COLORWAYS.find((c) => c.inkOnPanel && themeWireHex(c) === wire);
  return own ? screenTheme({ theme: own.key }, face) : spec;
}

/** The palette a face gets when nobody chose one: its own first colorway, else the server's. */
export function defaultTheme(face: string, server: ServerLook): string {
  return face === serverFace(server) ? SERVER_THEME : (faceColorways(face)[0]?.key ?? SERVER_THEME);
}

/** The colours of palette `theme` on `face`. */
export function paletteSpec(theme: string, face: string, server: ServerLook): ThemeSpec {
  return theme === SERVER_THEME || !findThemePreset(theme) ? serverSpec(server, face) : screenTheme({ theme }, face);
}

export type ResolvedLook = { face: string; theme: string; spec: ThemeSpec };

export function resolveLook(look: PhoneLook, server: ServerLook): ResolvedLook {
  const face = look.face ?? serverFace(server);
  const theme = look.theme ?? (look.face === undefined ? SERVER_THEME : defaultTheme(face, server));
  return { face, theme, spec: paletteSpec(theme, face, server) };
}

/**
 * The feeds this phone shows, in its order. When none of the listed ones are on
 * the server any more it shows them all: a stale choice must not blank a screen.
 */
export function selectFeeds(roster: readonly DeviceFeed[], ids: readonly string[] | undefined): readonly DeviceFeed[] {
  if (!ids || ids.length === 0) return roster;
  const byId = new Map(roster.map((feed) => [feed.id, feed]));
  const chosen = ids.flatMap((id) => byId.get(id) ?? []);
  return chosen.length > 0 ? chosen : roster;
}

// ---------------------------------------------------------------- pages

/** All plans (null), then each plan on its own. One plan has nothing to page through. */
export function pageList(feeds: readonly Pick<DeviceFeed, "id">[]): (string | null)[] {
  return feeds.length > 1 ? [null, ...feeds.map((feed) => feed.id)] : [null];
}

/** The page `step` along from `at`, round the ends. */
export function stepPage(pages: readonly (string | null)[], at: string | null, step: number): string | null {
  const i = Math.max(0, pages.indexOf(at));
  const n = pages.length;
  return n === 0 ? null : pages[(((i + step) % n) + n) % n];
}

const SWIPE_PX = 56;
/** A quick flick counts from this far. */
const FLICK_PX = 24;
const FLICK_PX_PER_MS = 0.4;

/** Which way a finished drag turns the page: 1 is the next one (dragged left), 0 is not a swipe. */
export function swipeStep(dx: number, dy: number, ms: number): -1 | 0 | 1 {
  const x = Math.abs(dx);
  if (x < 1.5 * Math.abs(dy)) return 0;
  const flick = x >= FLICK_PX && x / Math.max(1, ms) >= FLICK_PX_PER_MS;
  if (x < SWIPE_PX && !flick) return 0;
  return dx < 0 ? 1 : -1;
}
