import { stackSiblings } from "@/lib/quotas";
import type { FeedSource } from "@/lib/types";

/** What the server's own ordering looks at (realRoster in src/lib/quotas.ts). */
export type OrderedFeed = {
  id: string;
  group: "api" | "sub";
  ghost: boolean;
  unit: string;
  source: string;
  /** Only a week or month limit, no shorter one. */
  longWindowOnly?: boolean;
};

/**
 * The feeds as the screens list them: subscriptions, then API spend, dimmed ones
 * last in each. In the automatic order, plans with a short limit come first,
 * then long limits, then dollar feeds. A test keeps this equal to the server's.
 */
export function screenOrder<T extends OrderedFeed>(feeds: readonly T[], custom: boolean): T[] {
  const rank = (f: T) =>
    (f.group === "api" ? 8 : 0) + (f.ghost ? 6 : custom ? 0 : f.unit === "usd" ? 4 : f.longWindowOnly ? 2 : 0);
  const ranked = feeds.slice().sort((a, b) => rank(a) - rank(b));
  return custom ? ranked : stackSiblings(ranked, (f) => f.source as FeedSource);
}

/** `list` with the item at `from` moved to `to`. Out-of-range moves change nothing. */
export function moveItem<T>(list: readonly T[], from: number, to: number): T[] {
  const next = list.slice();
  if (from === to || from < 0 || to < 0 || from >= next.length || to >= next.length) return next;
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}

/**
 * The full order to save after the visible feeds were rearranged. The server
 * wants every feed exactly once, so feeds that are not listed keep their places
 * and the visible ones fill the rest in their new order.
 */
export function fullOrder(all: readonly string[], visible: readonly string[]): string[] {
  const listed = new Set(visible);
  const queue = visible.filter((id) => all.includes(id));
  return all.map((id) => (listed.has(id) ? queue.shift()! : id));
}

export type Extent = { top: number; height: number };

/** Where a row dragged by `dy` pixels would land: past every row whose middle its own middle has crossed. */
export function dropIndex(rows: readonly Extent[], from: number, dy: number): number {
  const own = rows[from];
  if (!own) return from;
  const middle = own.top + own.height / 2 + dy;
  return rows.filter((row, i) => i !== from && row.top + row.height / 2 < middle).length;
}

/** How far the row at `i` steps aside while the row at `from`, `size` pixels tall with its gap, hovers over `to`. */
export function stepAside(i: number, from: number, to: number, size: number): number {
  if (i > from && i <= to) return -size;
  if (i < from && i >= to) return size;
  return 0;
}
