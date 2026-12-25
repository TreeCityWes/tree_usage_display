import type { SortKey } from "./glance";

/** How this browser likes its dashboard. */
export type DashboardPrefs = {
  sort: SortKey;
  density: "comfortable" | "compact";
  /** Plans apart from feeds paid by use. */
  group: boolean;
  /** The device preview; null until chosen: open beside the feeds, closed below them or while nothing reports. */
  preview: boolean | null;
  /** Single-key shortcuts. */
  keys: boolean;
};

export const DEFAULT_PREFS: DashboardPrefs = { sort: "order", density: "comfortable", group: true, preview: null, keys: true };

/** Reads what was saved, member by member, so an old or damaged value never breaks the page. */
export function parsePrefs(text: string | null): DashboardPrefs {
  let saved: Partial<Record<keyof DashboardPrefs, unknown>> = {};
  try {
    const value: unknown = JSON.parse(text ?? "null");
    if (value && typeof value === "object") saved = value;
  } catch {
    // Not ours, or cut short: the defaults hold.
  }
  const bool = (v: unknown, otherwise: boolean) => (typeof v === "boolean" ? v : otherwise);
  return {
    sort: saved.sort === "urgent" || saved.sort === "reset" ? saved.sort : "order",
    density: saved.density === "compact" ? "compact" : "comfortable",
    group: bool(saved.group, DEFAULT_PREFS.group),
    preview: typeof saved.preview === "boolean" ? saved.preview : null,
    keys: bool(saved.keys, DEFAULT_PREFS.keys),
  };
}
