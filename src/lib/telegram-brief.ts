import type { TelegramMarks } from "@/lib/alert-book";
import { cleanText, ITEMS_SHOWN, type AlertItem, type AlertMessage } from "@/lib/alert-message";
import { aroundWords, bestToUse, dailyBudget, dailyBudgetText, feedOutlook, runOutKind, whenWords } from "@/lib/insights";
import type { AlertPrefs, FeedSnapshot, HistoryPayload, WindowSnapshot } from "@/lib/types";

const HOUR = 3_600_000;
const label = (feed: FeedSnapshot) => cleanText(feed.label) || "Subscription";

function change(history: HistoryPayload | undefined, id: string, meter: WindowSnapshot, now: number) {
  const series = history?.feeds.find(f => f.id === id)?.windows.find(w => w.key === meter.key && w.code === meter.code);
  const midnight = new Date(now).setHours(0, 0, 0, 0);
  const first = series?.points.find(([at]) => at >= midnight);
  if (!series || !first || first[0] >= now) return "";
  if (series.resets.some(at => at > first[0])) return "reset today";
  const delta = Math.round((meter.pct - first[1]) * 10) / 10;
  return delta < 0 ? "" : `+${delta} pts since ${new Date(first[0]).toTimeString().slice(0, 5)}`;
}

/** Plan from current readings on each collection. Commit the returned marks only after acceptance. */
export async function telegramBrief(
  feeds: FeedSnapshot[], prefs: AlertPrefs, previous: TelegramMarks | undefined, now: number,
  history: () => Promise<HistoryPayload>,
): Promise<{ message: AlertMessage; marks: TelegramMarks } | null> {
  const date = new Date(now);
  const day = date.toDateString();
  const hour = date.getHours();
  const morning = prefs.telegramMorning && hour >= 8 && hour < 12 && previous?.morning !== day;
  const evening = prefs.telegramEvening && hour >= 20 && previous?.evening !== day;
  if (!morning && !evening && !prefs.telegramForecast) return null;
  // A new collector has a grace period before it goes stale. Its seeded zero is not capacity.
  const live = feeds.filter(f =>
    f.enabled && f.configured && !f.ghost && !f.stale && f.unit === "%" && f.group === "sub" &&
    (!f.source || f.source === "manual" || f.checkedAt !== undefined)
  );
  const marks = { ...previous, warnings: Object.fromEntries(Object.entries(previous?.warnings ?? {})
    // A warning stands until the time it named; still running after that, the estimate was wrong and a new one may go out.
    // Older versions stored the reset here, which can be weeks off.
    .filter(([, at]) => at > now && at <= now + 24 * HOUR)) };
  const items: AlertItem[] = [];
  if (prefs.telegramForecast) {
    const risks = live.flatMap(feed => {
      const w = feedOutlook(feed, now).binding;
      if (!w || runOutKind(w) !== "sound" || !w.runsOutAt || !w.resetAt || w.runsOutAt <= now ||
          w.runsOutAt > now + 24 * HOUR || w.runsOutAt >= w.resetAt || feed.level === "crit") return [];
      const key = JSON.stringify([feed.id, w.key, w.code]);
      if (marks.warnings[key]) return [];
      return [{ feed, key, code: w.code, at: w.runsOutAt, reset: w.resetAt }];
    }).sort((a, b) => a.at - b.at);
    for (const risk of risks.slice(0, ITEMS_SHOWN - 1)) {
      items.push({ level: "warn", headline: `${label(risk.feed)} ${cleanText(risk.code, 8)} may run out ${aroundWords(risk.at, now)}`,
        detail: `Estimate based on current pace. Resets ${whenWords(risk.reset, now)}.` });
      marks.warnings[risk.key] = risk.at;
    }
  }
  const warning = items.length > 0;
  if (morning || evening) {
    const readings = evening ? await history().catch(() => undefined) : undefined;
    const rows: AlertItem[] = [];
    for (const feed of live) {
      const meters = Object.values(feed.windows).filter(w => w.metered && !w.idle && Number.isFinite(w.pct) && (w.noReset || w.resetAt > now));
      if (!meters.length) continue;
      const details = meters.map(w => {
        const budget = morning && dailyBudget(feed, w, now);
        const extra = budget ? dailyBudgetText(budget) : change(readings, feed.id, w, now);
        return `${cleanText(w.code, 8)} ${Math.max(0, 100 - Math.round(w.pct))}% left${extra ? " · " + extra : ""}`;
      });
      rows.push({ headline: label(feed), detail: details.join(" / "), level: feed.level });
    }
    if (rows.length) {
      items.push(...rows);
      marks[morning ? "morning" : "evening"] = day;
    }
  }
  if (!items.length) return null;
  const pick = bestToUse(live, now).find(s => s.status === "ready" && !s.tight &&
    live.some(f => f.id === s.feedId && f.level !== "crit"));
  if (pick) items.unshift({ level: "ok", headline: `Try ${cleanText(pick.label)}`, detail: cleanText(pick.reason, 180) });
  const title = [morning ? "Morning budget" : evening ? "Evening recap" : "", warning ? "Quota may run out before reset" : ""].filter(Boolean).join(" · ");
  return { marks, message: { kind: "summary", at: now, level: warning ? "warn" : "info", events: [], title, items } };
}
