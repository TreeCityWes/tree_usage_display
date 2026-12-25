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

/** The least room a face keeps when it is enlarged, CSS px: a phone's screen, long side and short side. */
const PHONE_SCREEN = { long: 720, short: 440 };

/**
 * How much /display is enlarged. Its faces are drawn for a phone; on a tablet or a wall screen, which is read from
 * further away, the same picture grows instead of the same small print getting more space around it.
 */
export function displayScale(width: number, height: number) {
  const fits = Math.min(Math.max(width, height) / PHONE_SCREEN.long, Math.min(width, height) / PHONE_SCREEN.short);
  return Math.min(3, Math.max(1, fits));
}

/** How far the phone display drifts to spread OLED wear (CSS px, each axis). More than this shows as uneven margins. */
export const BURN_IN_SHIFT_PX = 4;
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
