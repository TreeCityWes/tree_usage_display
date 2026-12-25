"use client";

import { useEffect, useState } from "react";
import { cydFaceBox, panelSize, type CydFacePreviewProps, type CydRect } from "@/lib/cyd-face";
import { drawCanopy } from "@/lib/cyd-faces/canopy";
import { boardTexts, drawDepartures, FLAP_STEP_MS, flapsMs } from "@/lib/cyd-faces/departures";
import { drawFlood } from "@/lib/cyd-faces/flood";
import { CydScene, inkColor, isDay, kitFeed, type KitFeed, type Prim } from "@/lib/cyd-faces/kit";
import { drawNumerals } from "@/lib/cyd-faces/numerals";
import type { ThemeSpec } from "@/lib/theme";

/** The scene's rectangles in order, each run of one colour as one path (so a scaled preview shows no seams in it). */
function ScenePaths({ prims, spec, landscape, label }: { prims: readonly Prim[]; spec: ThemeSpec; landscape: boolean; label: string }) {
  const runs: { ink: number; d: string }[] = [];
  for (const [x, y, w, h, ink] of prims) {
    const box = `M${x} ${y}h${w}v${h}h${-w}z`;
    const last = runs[runs.length - 1];
    if (last?.ink === ink) last.d += box;
    else runs.push({ ink, d: box });
  }
  const { w, h } = panelSize(landscape);
  return (
    <svg className="absolute inset-0" width={w} height={h} viewBox={`0 0 ${w} ${h}`} role="img" aria-label={label}>
      {runs.map((r, i) => (
        <path key={i} d={r.d} fill={inkColor(spec, r.ink)} />
      ))}
    </svg>
  );
}

type DrawFace = (d: CydScene, box: CydRect, feeds: readonly KitFeed[]) => void;

function sceneFace(name: string, draw: DrawFace) {
  return function SceneCydFace({ feeds, spec, landscape, offline }: CydFacePreviewProps) {
    const scene = new CydScene(!offline, isDay(spec));
    draw(scene, cydFaceBox(landscape), feeds.map(kitFeed));
    return <ScenePaths prims={scene.prims} spec={spec} landscape={landscape} label={`${name} face, ${feeds.length} plans`} />;
  };
}

export const CanopyCydFace = sceneFace("Canopy", drawCanopy);
export const FloodCydFace = sceneFace("Flood", drawFlood);
export const NumeralsCydFace = sceneFace("Numerals", drawNumerals);

type Turn = { was: readonly string[]; ms: number };

/** Departures: when a reading changes, the flaps turn as they do on the panel; with reduced motion they just change. */
export function DeparturesCydFace({ feeds, spec, landscape, offline }: CydFacePreviewProps) {
  const box = cydFaceBox(landscape);
  const kit = feeds.map(kitFeed);
  // As main.cpp: a change of the page itself (count, size, link) redraws the board at rest.
  const page = `${landscape} ${offline} ${kit.length}`;
  const texts = boardTexts(box, kit, !offline).join("\n");
  const [shown, setShown] = useState({ page, texts });
  const [turn, setTurn] = useState<Turn | null>(null);
  if (shown.page !== page || shown.texts !== texts) {
    setShown({ page, texts });
    setTurn(shown.page === page ? { was: shown.texts.split("\n"), ms: 0 } : null);
  }
  const was = turn?.was;
  const rows = kit.length;
  useEffect(() => {
    if (!was) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let ms = 0;
    const id = window.setInterval(
      () => {
        ms += FLAP_STEP_MS;
        setTurn(still || ms >= flapsMs(rows) ? null : { was, ms });
      },
      still ? 0 : FLAP_STEP_MS,
    );
    return () => window.clearInterval(id);
  }, [was, rows]);
  const scene = new CydScene(!offline, isDay(spec));
  drawDepartures(scene, box, kit, turn ?? undefined);
  return <ScenePaths prims={scene.prims} spec={spec} landscape={landscape} label={`Departures face, ${feeds.length} plans`} />;
}
