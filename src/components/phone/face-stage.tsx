"use client";

import { memo, useMemo } from "react";
import { FACE_COMPONENTS, type FaceProps } from "@/components/faces";
import { FeedFocusProvider } from "@/components/phone/feed-focus";
import { PhoneTile } from "@/components/phone-tile";
import { feedState, tileLayout } from "@/lib/tile-layout";

type StageProps = FaceProps & {
  face: string;
  /** The plan shown on its own, or null for all of them. */
  focus: string | null;
  onFocus: (id: string | null) => void;
  viewport?: { w: number; h: number };
};

/** One face in a box: the one place that knows which component draws which key. Used by the display and by the look picker's previews. */
export function FaceStage({ face, focus, onFocus, viewport, ...props }: StageProps) {
  const Face = FACE_COMPONENTS[face];
  return Face ? (
    <FeedFocusProvider id={focus} onChange={onFocus}>
      <Face {...props} />
    </FeedFocusProvider>
  ) : (
    <ClassicFace {...props} focus={focus} onFocus={onFocus} viewport={viewport} />
  );
}

const BUTTON = "absolute cursor-pointer rounded-sm focus-visible:outline-2 focus-visible:-outline-offset-2";

/** The dial tiles. One plan on its own gets the one-tile layout, with room for every window. */
const ClassicFace = memo(function ClassicFace({ feeds, spec, width, height, offline, ambient, motion, fontEpoch, focus, onFocus, viewport }: Omit<StageProps, "face">) {
  const only = focus === null ? undefined : feeds.find((feed) => feed.id === focus);
  const shown = useMemo(() => (only ? [only] : feeds), [only, feeds]);
  // The geometry depends only on the box, the viewport, and each feed's window count and state, so a poll
  // that moves a reading re-renders that tile and no other.
  const layoutKey = `${width}x${height}|${viewport?.w}x${viewport?.h}|${shown.map((f) => `${f.w.length}${feedState(f) ?? ""}`).join(",")}`;
  const tiles = useMemo(
    () => tileLayout(shown.length, width, height, shown, { viewport }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed on what the geometry reads; see layoutKey
    [layoutKey],
  );
  // A box too small for any fit gets a scrolling grid (tileLayout's last resort); size the scroller to it.
  const w = tiles.reduce((m, t) => Math.max(m, t.tile.x + t.tile.w), 0);
  const h = tiles.reduce((m, t) => Math.max(m, t.tile.y + t.tile.h), 0);
  return (
    // The measured box never scrolls, so a scrollbar cannot shrink it and re-run the layout.
    <div className={`absolute inset-0 ${w > width || h > height ? "overflow-auto" : "overflow-hidden"}`}>
      <div className="relative" style={{ width: w, height: h }}>
        {tiles.map((geom) => {
          const feed = shown[geom.index];
          return (
            <PhoneTile key={feed.id} geom={geom} feed={feed} spec={spec} offline={offline} ambient={ambient} motion={motion} fontEpoch={fontEpoch} />
          );
        })}
        {feeds.length > 1 &&
          tiles.map(({ index, tile }) => (
            <button
              key={shown[index].id}
              type="button"
              aria-label={only ? "Show all plans" : `Show ${shown[index].n} on its own`}
              onClick={() => onFocus(only ? null : shown[index].id)}
              className={BUTTON}
              style={{ left: tile.x, top: tile.y, width: tile.w, height: tile.h, outlineColor: spec.accent }}
            />
          ))}
      </div>
    </div>
  );
});
