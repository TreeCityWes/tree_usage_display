import { FACE_LIST, type FaceSpec } from "@/lib/faces";
import { DEFAULT_THEME_KEY, faceColorways, type Colorway } from "@/lib/theme";
import { isLight } from "@/lib/theme-tools";

export type FaceFilter = "all" | "quiet" | "playful" | "dense" | "light" | "cyd";

export const FACE_FILTERS: readonly { key: FaceFilter; label: string; about: string }[] = [
  { key: "all", label: "All", about: "Every face." },
  { key: "quiet", label: "Quiet", about: "Little on the screen, easy to live with." },
  { key: "playful", label: "Playful", about: "Tells the numbers as a scene or a game." },
  { key: "dense", label: "Dense", about: "Every plan and window at once." },
  { key: "light", label: "Light", about: "Has a pale palette, shown here." },
  { key: "cyd", label: "On the CYD", about: "The small LCD draws these itself." },
];

/** How each face feels. "Light" and "On the CYD" are worked out, not listed. */
const MOOD: Record<string, readonly FaceFilter[]> = {
  classic: ["dense"],
  "flight-deck": ["quiet"],
  "assay-bank": ["playful"],
  "quota-tape": ["dense"],
  "signal-plan": ["dense"],
  "drawer-meters": ["playful"],
  "filament-bay": ["dense"],
  halo: ["playful"],
  flood: ["playful"],
  meridian: ["quiet"],
  tessera: ["dense"],
  orrery: ["quiet"],
  transit: ["playful"],
  almanac: ["quiet"],
  arcade: ["playful"],
  numerals: ["quiet"],
  canopy: ["playful"],
  departures: ["dense"],
};

/** A face's first pale colorway: a pale ground, or a pale card with ink on it. */
export function lightColorway(face: string): Colorway | undefined {
  return faceColorways(face).find((c) => isLight(c.inkOnPanel ? c.panel : c.bg));
}

export function facesFor(filter: FaceFilter): readonly FaceSpec[] {
  if (filter === "all") return FACE_LIST;
  if (filter === "cyd") return FACE_LIST.filter((f) => f.cyd);
  if (filter === "light") return FACE_LIST.filter((f) => lightColorway(f.key));
  return FACE_LIST.filter((f) => MOOD[f.key]?.includes(filter));
}

/** The palette a face is first shown in: its own, or the original for Classic. */
export function ownTheme(face: string, filter: FaceFilter): string {
  const own = filter === "light" ? lightColorway(face) : faceColorways(face)[0];
  return own?.key ?? DEFAULT_THEME_KEY;
}


/** These always draw a bay of six, so fewer feeds would leave holes in a miniature. The rest read better with three. */
const BAY_OF_SIX = new Set(["flight-deck", "assay-bank", "quota-tape", "signal-plan", "drawer-meters", "filament-bay"]);
export const miniFeeds = (face: string) => (BAY_OF_SIX.has(face) ? 6 : 3);
