export type Side = "top" | "bottom";
export type Align = "start" | "center" | "end";
export type Rect = { left: number; top: number; width: number; height: number };
export type Size = { width: number; height: number };

/** Where a floating panel goes: on its side, flipped when it does not fit, always inside the viewport. */
export function placeFloating(
  anchor: Rect,
  panel: Size,
  viewport: Size,
  { side = "bottom", align = "center", gap = 8, margin = 8 }: { side?: Side; align?: Align; gap?: number; margin?: number } = {},
): { left: number; top: number; side: Side } {
  const above = anchor.top - gap - margin;
  const below = viewport.height - (anchor.top + anchor.height) - gap - margin;
  const room = { top: above, bottom: below };
  const other: Side = side === "top" ? "bottom" : "top";
  const used = room[side] >= panel.height || room[side] >= room[other] ? side : other;
  const rawTop = used === "top" ? anchor.top - gap - panel.height : anchor.top + anchor.height + gap;
  const rawLeft =
    align === "start"
      ? anchor.left
      : align === "end"
        ? anchor.left + anchor.width - panel.width
        : anchor.left + anchor.width / 2 - panel.width / 2;
  const fit = (v: number, size: number, max: number) => Math.max(margin, Math.min(v, max - size - margin));
  return { left: fit(rawLeft, panel.width, viewport.width), top: fit(rawTop, panel.height, viewport.height), side: used };
}
