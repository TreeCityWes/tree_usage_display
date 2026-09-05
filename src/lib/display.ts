import type { DeviceWindow } from "@/lib/types";

/** Matches firmware `MAX_FEEDS` — device roster truncates beyond this. */
export const DEVICE_FEEDS_MAX = 8;

/** Landscape roster geometry mirrored by drawRosterScreen in main.cpp. */
export function meterColumn(windows: DeviceWindow[], index: number) {
  const onlyLong = windows.length === 1 && ["W", "M"].includes(windows[0].k);
  const columns = windows.length === 2 || onlyLong ? 2 : 1;
  const width = columns === 2 ? 90 : 188;
  return { left: 128 + (onlyLong ? 1 : index) * (width + 8), width };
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
