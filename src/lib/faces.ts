/**
 * Display faces: whole-screen looks for the multi-feed view and the single-feed view.
 *
 * "classic" is the dial-tile layout both screens have always drawn. The rest
 * come from the day-10 style exploration (design-council/day10-styles). Every
 * face renders on the phone's /display; the CYD firmware draws the ones marked
 * `cyd` and falls back to classic for the rest (and for any key it does not
 * know, so a newer server never blanks an older board).
 *
 * The device payload carries the key as `fc`, omitted for classic.
 */

export type FaceSpec = {
  key: string;
  name: string;
  /** One line for the settings picker. */
  pitch: string;
  /** True when the CYD firmware draws this face (cheap enough for its 33 ms step budget). */
  cyd: boolean;
};

export const FACE_LIST: readonly FaceSpec[] = [
  { key: "classic", name: "Classic", pitch: "Dial tiles with window rows; the original look.", cyd: true },
  { key: "flight-deck", name: "Flight Deck", pitch: "Pointer instruments on ivory faces in a dark binnacle.", cyd: false },
  { key: "assay-bank", name: "Assay Bank", pitch: "Glass assay tubes with graduated scales.", cyd: false },
  { key: "quota-tape", name: "Quota Tape", pitch: "A trading-floor ticker of usage rows and tape bars.", cyd: false },
  { key: "signal-plan", name: "Signal Plan", pitch: "Blueprint linework: plan-view bars and survey marks.", cyd: true },
  { key: "drawer-meters", name: "Drawer Meters", pitch: "Panel meters from a junk drawer, needles on printed cards.", cyd: true },
  { key: "filament-bay", name: "Filament Bay", pitch: "Seven-segment filament digits and lamp bars.", cyd: true },
  { key: "halo", name: "Halo", pitch: "Neon rings that fill toward their limit.", cyd: false },
  { key: "flood", name: "Flood", pitch: "Each tile fills with colour like a tank.", cyd: true },
  { key: "meridian", name: "Meridian", pitch: "Quiet instrument arcs with a reset meridian.", cyd: false },
  { key: "tessera", name: "Tessera", pitch: "Mosaic tiles: one usage grammar across six gauges.", cyd: false },
  { key: "orrery", name: "Orrery", pitch: "Plans as planets on one engraved dial: see who is ahead of pace.", cyd: false },
  { key: "transit", name: "Transit", pitch: "A metro map: each plan is a line, its train at today's usage.", cyd: false },
  { key: "almanac", name: "Almanac", pitch: "A printed page: large figures, hairlines and plain sentences.", cyd: false },
  { key: "arcade", name: "Arcade", pitch: "Every plan is a player with an energy bar that runs down.", cyd: false },
  { key: "numerals", name: "Numerals", pitch: "One plan at a time, as large as the screen allows.", cyd: false },
  { key: "canopy", name: "Canopy", pitch: "Every plan is a tree; its leaves are the allowance left.", cyd: false },
  { key: "departures", name: "Departures", pitch: "A split-flap station board: how full, how long, last call.", cyd: false },
] as const;

export const FACE_KEYS: readonly string[] = FACE_LIST.map((face) => face.key);
export const DEFAULT_FACE_KEY = "classic";

export function isValidFaceKey(key: string): boolean {
  return FACE_KEYS.includes(key);
}

export function findFace(key: string | undefined): FaceSpec {
  return FACE_LIST.find((face) => face.key === key) ?? FACE_LIST[0];
}

/** The face the CYD draws for a stored face: itself when the firmware has it, classic otherwise. */
export function cydFace(key: string | undefined): string {
  const face = findFace(key);
  return face.cyd ? face.key : DEFAULT_FACE_KEY;
}
