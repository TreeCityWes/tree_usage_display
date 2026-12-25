import { DAY_MIN, fromHhMm, toHhMm } from "@/lib/day-clock";
import { FACE_LIST } from "@/lib/faces";
import { PROGRAMME_MAX } from "@/lib/programme";
import { DEFAULT_THEME_KEY, faceColorways, findThemePreset, screenTheme, type ThemeSpec } from "@/lib/theme";
import type { Look, Programme, SavedTheme, Store } from "@/lib/types";
import { uiTheme } from "@/lib/ui-theme";

/** Ready-made look schedules, and moving between the two kinds without losing the list. */

type LookStore = Pick<Store, "customBg" | "customGlow" | "savedThemes">;
export type Slot = Look & { start: string };

const isLight = (spec: ThemeSpec) => uiTheme(spec).light;
const bright = (theme: string, face: string, store: LookStore) => isLight(screenTheme({ ...store, theme }, face));

/** The face's first own palette that is light (or dark), if it has one. */
const own = (face: string, light: boolean) => faceColorways(face).find((c) => isLight(c) === light)?.key;

/** The look it has now by day in a light palette and at night in a dark one, keeping the face. */
export function dayAndNight(current: Look, store: LookStore): Slot[] {
  const nowLight = bright(current.theme, current.face, store);
  const day = nowLight ? current.theme : (own(current.face, true) ?? "meridian-bone");
  const night = nowLight ? (own(current.face, false) ?? DEFAULT_THEME_KEY) : current.theme;
  return [
    { start: "07:00", face: current.face, theme: day },
    { start: "20:00", face: current.face, theme: night },
  ];
}

const EVENING: Slot[] = [
  { start: "08:00", face: "departures", theme: "departures-concourse" },
  { start: "18:00", face: "almanac", theme: "almanac-night" },
  { start: "22:30", face: "numerals", theme: "numerals-blackout" },
];

const withOwnPalette = (face: string): Look => ({ face, theme: faceColorways(face)[0]?.key ?? DEFAULT_THEME_KEY });

export type Plan = { key: string; name: string; note: string; programme: Programme };

export function schedulePlans(current: Look, store: LookStore): Plan[] {
  return [
    { key: "day-night", name: "Light by day, dark at night", note: "Your face, two palettes: light from 07:00, dark from 20:00.", programme: { mode: "schedule", slots: dayAndNight(current, store) } },
    { key: "evening", name: "Work, evening, night", note: "A departure board for work, a printed page after 18:00, one large number after 22:30.", programme: { mode: "schedule", slots: EVENING } },
  ];
}

export function rotationPlans(): Plan[] {
  const both = FACE_LIST.filter((f) => f.cyd).map((f) => withOwnPalette(f.key));
  const phone = ["halo", "orrery", "transit", "canopy", "departures", "almanac", "meridian", "arcade"].map(withOwnPalette);
  return [
    { key: "both", name: "Faces for both screens", note: `The ${both.length} faces the small display can draw too, an hour each.`, programme: { mode: "rotate", everyMin: 60, items: both.slice(0, PROGRAMME_MAX) } },
    { key: "phone", name: "A tour for the phone", note: "Eight detailed faces, 30 minutes each. The small display stays on Classic.", programme: { mode: "rotate", everyMin: 30, items: phone } },
  ];
}

/** Turns a rotation into a schedule, its looks spread evenly from 06:00, or a schedule into a rotation. */
export function convertProgramme(from: Programme, to: "schedule" | "rotate"): Programme | null {
  if (from.mode === to) return from;
  if (from.mode === "schedule") return { mode: "rotate", everyMin: 60, items: from.slots.map(({ face, theme }) => ({ face, theme })) };
  if (from.mode === "rotate") {
    const step = Math.floor(DAY_MIN / from.items.length / 30) * 30;
    const slots = from.items.map((look, i) => ({ start: toHhMm(360 + i * step), ...look }));
    return { mode: "schedule", slots: slots.sort((a, b) => (a.start < b.start ? -1 : 1)) };
  }
  return null;
}

/** A start time for a new slot: the middle of the longest gap, on the half hour, that no slot uses. */
export function freeStart(slots: readonly Slot[]): string {
  if (slots.length === 0) return "07:00";
  const starts = slots.map((s) => fromHhMm(s.start) ?? 0).sort((a, b) => a - b);
  let best = { at: starts[0], gap: 0 };
  starts.forEach((at, i) => {
    const gap = (starts[i + 1] ?? starts[0] + DAY_MIN) - at;
    if (gap > best.gap) best = { at, gap };
  });
  const middle = best.at + best.gap / 2;
  const round = Math.round(middle / 30) * 30;
  const taken = (min: number) => starts.includes(((min % DAY_MIN) + DAY_MIN) % DAY_MIN);
  return toHhMm(taken(round) ? Math.floor(middle) : round);
}

/** What a palette key is called on screen. */
export function paletteName(theme: string, savedThemes: readonly SavedTheme[] | undefined): string {
  if (theme === "custom") return "Custom colours";
  return savedThemes?.find((t) => `saved:${t.id}` === theme)?.name ?? findThemePreset(theme)?.name ?? "Phosphor";
}
