import type { DeviceWindow } from "@/lib/types";

/** Matches firmware `MAX_FEEDS` — device roster truncates beyond this. */
export const DEVICE_FEEDS_MAX = 8;

/** Landscape roster geometry mirrored by drawRosterScreen in main.cpp. */
export function meterColumn(windows: DeviceWindow[], index: number) {
  const width = windows.length === 2 ? 90 : 188;
  return { left: 128 + index * (width + 8), width };
}

/** Same compact freshness label on the LCD and its preview. */
export function checkedLabel(age?: number) {
  if (age === undefined) return "NOT CHECKED";
  return age < 60 ? `CHECKED ${age}M AGO` : age < 1440
    ? `CHECKED ${Math.floor(age / 60)}H AGO`
    : `CHECKED ${Math.floor(age / 1440)}D AGO`;
}

export function resetDuration(minutes: number) {
  if (minutes >= 1440) return `${Math.floor(minutes / 1440)}D ${Math.floor(minutes % 1440 / 60)}H`;
  if (minutes >= 60) return `${Math.floor(minutes / 60)}H ${minutes % 60}M`;
  return `${minutes}M`;
}

/**
 * Tile grid for the phone display (/display). The phone gets the whole roster
 * on one screen instead of paging like the 240×320 CYD. Up to three feeds in
 * landscape stand tall (ring over meters); more than that wrap into two rows of
 * wide tiles (ring beside meters). Portrait stacks one or two columns.
 */
export function phoneGrid(count: number, landscape: boolean) {
  const n = Math.max(1, Math.min(count, DEVICE_FEEDS_MAX));
  if (landscape) {
    if (n <= 3) return { cols: n, rows: 1, tall: true };
    const cols = n === 4 ? 2 : n <= 6 ? 3 : 4;
    return { cols, rows: Math.ceil(n / cols), tall: false };
  }
  const cols = n <= 3 ? 1 : 2;
  const rows = Math.ceil(n / cols);
  return { cols, rows, tall: cols === 1 && rows <= 2 };
}

/** How far the phone display drifts to spread OLED wear (CSS px, each axis). */
export const BURN_IN_SHIFT_PX = 3;
/** How often it drifts to the next position. */
export const BURN_IN_STEP_MS = 2 * 60 * 1000;

/**
 * Old phones are usually OLED, and a dashboard that never moves burns its
 * outline into the panel. Walk a 3×3 grid of small offsets, one step every
 * BURN_IN_STEP_MS, so no pixel stays lit at the same spot for hours.
 */
export function burnInOffset(now: number) {
  const step = Math.floor(now / BURN_IN_STEP_MS) % 9;
  return {
    x: ((step % 3) - 1) * BURN_IN_SHIFT_PX,
    y: (Math.floor(step / 3) - 1) * BURN_IN_SHIFT_PX,
  };
}
