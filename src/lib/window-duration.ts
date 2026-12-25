import type { WindowKey } from "@/lib/types";

export const WINDOW_MS: Record<WindowKey, number> = {
  hour: 60 * 60 * 1000,
  day: 24 * 60 * 60 * 1000,
  week: 7 * 24 * 60 * 60 * 1000,
};

/**
 * A window's real length. Collectors carry a 5-hour meter in the hour slot, a
 * monthly one in the week slot and (OpenCode) a weekly one in the day slot
 * (code "5H" / "M" / "W"), so the slot's own length would put the window start
 * hours or weeks off and discard the burn history. A month is taken as 30 days.
 */
export function windowMs(key: WindowKey, code?: string): number {
  if (code === "5H") return 5 * 60 * 60 * 1000;
  if (code === "M") return 30 * 24 * 60 * 60 * 1000;
  if (code === "3M") return 90 * 24 * 60 * 60 * 1000;
  if (code === "6M") return 180 * 24 * 60 * 60 * 1000;
  if (code === "1Y") return 365 * 24 * 60 * 60 * 1000;
  if (code === "W") return WINDOW_MS.week;
  return WINDOW_MS[key];
}

export const WINDOW_CODE: Record<WindowKey, "H" | "D" | "W"> = {
  hour: "H",
  day: "D",
  week: "W",
};
