"use client";

import { memo, useCallback, useMemo, useState } from "react";
import { useFontsLoaded } from "@/components/phone-chrome";
import { Icon, Switch } from "@/components/ui";
import type { FaceSpec } from "@/lib/faces";
import { faceColorways, THEME_PRESETS } from "@/lib/theme";
import { feedState } from "@/lib/tile-layout";
import type { DeviceFeed } from "@/lib/types";
import { cn } from "@/lib/utils";
import { FaceMini, MINI } from "./face-canvas";
import { FACE_FILTERS, facesFor, ownTheme, type FaceFilter } from "./face-notes";
import { radioGridKeys, tabStop } from "./radio-grid";
import { useLatest } from "./use-latest";
import type { LookApi } from "./use-look";

type CardProps = {
  face: FaceSpec;
  theme: string;
  specFor: LookApi["specFor"];
  feeds: readonly DeviceFeed[];
  fontEpoch: number;
  checked: boolean;
  stored: boolean;
  stop: boolean;
  onPick: (face: string) => void;
  onConfirm: () => void;
};

const FaceCard = memo(function FaceCard({ face, theme, specFor, feeds, fontEpoch, checked, stored, stop, onPick, onConfirm }: CardProps) {
  const id = `face-${face.key}`;
  // Presets resolve to one object each, so the miniature does not redraw when some other palette changed.
  const spec = useMemo(() => specFor(theme, face.key), [specFor, theme, face.key]);
  return (
    <div className={cn("relative flex flex-col overflow-hidden rounded-md border bg-well", checked ? "border-primary ring-1 ring-primary" : "border-line hover:border-edge")}>
      <FaceMini face={face.key} spec={spec} feeds={feeds} fontEpoch={fontEpoch} />
      <div className="flex flex-1 flex-col gap-1 border-t border-line bg-panel px-3 py-2.5">
        <div className="flex items-center gap-1.5">
          {checked && <Icon name="check" size={16} strokeWidth={2.5} className="text-glow" />}
          <span id={id} className="min-w-0 truncate text-sm font-semibold text-text">
            {face.name}
          </span>
        </div>
        <p id={`${id}-note`} className="text-[0.8125rem] leading-snug text-dim">
          <span className="@max-lg:sr-only">{face.pitch} </span>
          <span className="flex items-center gap-1.5 text-xs @lg:mt-1.5">
            <Icon name={face.cyd ? "chip" : "phone"} size={14} />
            {face.cyd ? "Phone and CYD" : "Phone only"}
          </span>
          {stored && <span className="mt-1 block text-xs font-semibold text-text">In use now</span>}
        </p>
      </div>
      {/* The button covers the card: a face has buttons of its own, and those cannot sit inside one. */}
      <button
        type="button"
        role="radio"
        aria-checked={checked}
        aria-labelledby={id}
        aria-describedby={`${id}-note`}
        tabIndex={stop ? 0 : -1}
        onClick={() => onPick(face.key)}
        onDoubleClick={onConfirm}
        className="absolute inset-0 cursor-pointer scroll-mt-(--stage-h,1rem) scroll-mb-28 rounded-md focus-visible:-outline-offset-2"
      />
    </div>
  );
});

/** Every face as a live miniature with the user's own readings. Picking one previews it; Enter or a double click applies it. */
export function FaceGallery({ look, feeds }: { look: LookApi; feeds: readonly DeviceFeed[] }) {
  const [picked, setFilter] = useState<FaceFilter>("all");
  const { theme, face: current } = look.look;
  // Someone who made or tuned a palette most likely wants to keep it.
  const own = theme === "custom" || theme.includes(":") || look.editing;
  const [keepChoice, setKeep] = useState<boolean | null>(null);
  const keep = keepChoice ?? own;
  // Every card keeps the chosen palette then, so there are no pale ones to show.
  const filters = FACE_FILTERS.filter((f) => !(keep && f.key === "light"));
  const filter = keep && picked === "light" ? "all" : picked;
  const fontEpoch = useFontsLoaded();
  // The same plans on every card, so how much a face fits can be compared. Those with a live reading show it best.
  const shown = useMemo(() => {
    const live = (f: DeviceFeed) => feedState(f) === null;
    return [...feeds.filter(live), ...feeds.filter((f) => !live(f))].slice(0, 6);
  }, [feeds]);
  const faces = facesFor(filter);
  const stop = tabStop(faces.map((f) => f.key), current);

  /** The palette a card is drawn in, which is the palette picking it gives. */
  const themeFor = (face: string) => {
    if (keep || face === current) return theme;
    const suits = faceColorways(face).some((c) => c.key === theme) || (face === "classic" && THEME_PRESETS.some((p) => p.key === theme));
    return suits && filter !== "light" ? theme : ownTheme(face, filter);
  };
  const live = useLatest({
    pick: (face: string) => look.choose({ face, theme: themeFor(face) }),
    confirm: () => {
      if (look.pending) void look.apply();
    },
  });
  const onPick = useCallback((face: string) => live.current.pick(face), [live]);
  const onConfirm = useCallback(() => live.current.confirm(), [live]);

  /** One measured column width drives every miniature's scale. */
  const grid = useCallback((el: HTMLDivElement | null) => {
    if (!el) return;
    const observer = new ResizeObserver(() => {
      const card = el.firstElementChild as HTMLElement | null;
      if (card) el.style.setProperty("--mini", String(card.clientWidth / MINI.w));
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return (
    <div className="@container flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
        <div role="group" aria-label="Show faces that are" className="flex flex-wrap gap-2">
          {filters.map((f) => (
            <button
              key={f.key}
              type="button"
              aria-pressed={filter === f.key}
              title={f.about}
              onClick={() => setFilter(f.key)}
              className={cn(
                "hit-40 inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-sm border px-3 text-sm font-medium transition-colors",
                filter === f.key ? "border-primary bg-primary text-on-primary" : "border-edge text-dim hover:bg-hover hover:text-text",
              )}
            >
              {f.label}
              <span className="t-num text-xs">{facesFor(f.key).length}</span>
            </button>
          ))}
        </div>
        <Switch label="Keep my palette" checked={keep} onCheckedChange={setKeep} />
      </div>
      <p className="max-w-prose text-[0.8125rem] text-dim">
        {FACE_FILTERS.find((f) => f.key === filter)?.about} {keep ? "Drawn in the palette you have chosen." : "Drawn in the palette each was designed with."} Pick one to preview it. Double-click, or press
        Enter, to apply it at once.
      </p>
      <div ref={grid} role="radiogroup" aria-label="Face" onKeyDown={(e) => radioGridKeys(e, onConfirm)} className="grid grid-cols-2 gap-3 @2xl:grid-cols-3 @5xl:grid-cols-4">
        {faces.map((face) => (
          <FaceCard
            key={face.key}
            face={face}
            theme={themeFor(face.key)}
            specFor={look.specFor}
            feeds={shown}
            fontEpoch={fontEpoch}
            checked={face.key === current}
            stored={face.key === look.stored.face}
            stop={face.key === stop}
            onPick={onPick}
            onConfirm={onConfirm}
          />
        ))}
      </div>
    </div>
  );
}
