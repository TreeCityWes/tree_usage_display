import { cycleFacts } from "@/lib/quota-cycles";
import { billingSource } from "@/lib/subscription-price";
import type { FeedSnapshot, HistoryPayload, Store } from "@/lib/types";

const HOUR = 3_600_000;
const WEEK = 168 * HOUR;

/** Compare meters separately. A short-window cap can matter even on a quiet weekly plan. */
export function subscriptionReport(store: Store, feeds: FeedSnapshot[], history: HistoryPayload) {
  const active = feeds.filter(f => f.enabled && f.configured && !f.ghost && f.group === "sub");
  const groups = new Map<string, FeedSnapshot[]>();
  for (const feed of active) {
    const owner = billingSource(feed.source);
    const id = owner ? store.feeds.find(f => f.source === owner)?.id : feed.id;
    if (!id) continue;
    const members = groups.get(id) ?? [];
    members.push(feed);
    groups.set(id, members);
  }
  const plans = Array.from(groups, ([id, members]) => {
    const owner = store.feeds.find(f => f.id === id)!;
    const meters = members.flatMap(feed => {
      const past = history.feeds.find(f => f.id === feed.id);
      return Object.values(feed.windows).filter(w => w.metered && w.code !== "BAL").map(w => {
        const series = past?.windows.find(h => h.key === w.key && h.code === w.code);
        const recent = series?.points.filter(([at]) => at >= history.to - WEEK) ?? [];
        const peak = recent.reduce<number | null>((best, [, pct]) => Math.max(best ?? 0, pct), null);
        const facts = series ? cycleFacts(series, 3 * HOUR) : null;
        const covered = recent.length > 0 && recent[0][0] <= history.to - WEEK + 3 * HOUR &&
          recent.at(-1)![0] >= history.to - 3 * HOUR &&
          recent.every(([at], i) => !i || at - recent[i - 1][0] <= 3 * HOUR);
        return {
          label: feed.id === id ? w.code : `${feed.label} ${w.code}`,
          peak, facts, covered,
          highest: series?.points.reduce((best, [, pct]) => Math.max(best, pct), 0) ?? 0,
        };
      });
    });
    const missing = !members.some(f => f.id === id) || members.some(f => f.stale || !Object.values(f.windows).some(w => w.metered));
    const capped = meters.some(m => (m.peak ?? 0) >= 99.5);
    const enough = meters.length > 0 && meters.every(m => m.covered && (m.facts?.cycles ?? 0) >= 2);
    const low = enough && meters.every(m => m.highest < 50) && members.every(f => f.worstPct < 50);
    const review = !missing && low && owner.monthlyCents !== 0;
    const advice = missing ? "Waiting for fresh readings" :
      capped ? "Limit reached in the last 7 days · check the tightest meter before switching" :
      !enough ? "Gathering history" :
      review ? "Review a lower tier · all recorded peaks below 50%" :
      low ? "Light use on a free plan" : "No consistent underuse";
    return { id, label: owner.label, cents: owner.monthlyCents ?? null, meters, advice, review };
  });
  const priced = plans.filter(p => p.cents !== null);
  return {
    plans, priced: priced.length,
    totalCents: priced.reduce((sum, p) => sum + (p.cents ?? 0), 0),
    reviewCents: priced.filter(p => p.review).reduce((sum, p) => sum + (p.cents ?? 0), 0),
  };
}

export type SubscriptionReport = ReturnType<typeof subscriptionReport>;
