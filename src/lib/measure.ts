/**
 * Width of text as the browser will draw it: the larger of the monospace
 * estimate and a canvas measurement in the page's loaded face (`--font-display`
 * for names and the title, `--font-lcd` for the chrome's small text), so wide
 * glyphs still fit or ellipsize instead of running over. On the server (no
 * document) it is the estimate alone, which is the floor.
 */

import { textWidth } from "@/lib/tile-layout";

type FaceVar = "--font-display" | "--font-lcd";

let ctx: CanvasRenderingContext2D | null | undefined;
const faces: Partial<Record<FaceVar, string>> = {};

function faceTextWidth(face: FaceVar, text: string, px: number, tracking: number, weight: number): number {
  const estimate = textWidth(text, px, tracking);
  if (typeof document === "undefined") return estimate;
  if (ctx === undefined) ctx = document.createElement("canvas").getContext("2d");
  // Read the face until it is set: a first call before the font variable lands must not pin the estimate.
  if (!faces[face]) faces[face] = getComputedStyle(document.documentElement).getPropertyValue(face).trim();
  const family = faces[face];
  if (!ctx || !family) return estimate;
  ctx.font = `${weight} ${px}px ${family}`;
  const measured = ctx.measureText(text).width + text.length * tracking * px;
  return Math.max(estimate, measured);
}

/** Display-face text (tile names, the header title), 600 by default. */
export function displayTextWidth(text: string, px: number, tracking: number, weight = 600): number {
  return faceTextWidth("--font-display", text, px, tracking, weight);
}

/** LCD-face text (the link state, the clock). */
export function lcdTextWidth(text: string, px: number, tracking: number): number {
  return faceTextWidth("--font-lcd", text, px, tracking, 400);
}
