import { cleanText, type AlertItem, type AlertMessage } from "@/lib/alert-message";
import type { TelegramMarks } from "@/lib/alert-book";
import { monthlyPrice } from "@/lib/subscription-price";
import type { SubscriptionReport } from "@/lib/subscriptions";

export async function weeklyReport(now: number, previous: TelegramMarks | undefined, load: () => Promise<SubscriptionReport>) {
  const date = new Date(now);
  const day = date.toDateString();
  if (date.getDay() !== 1 || date.getHours() < 9 || previous?.weekly === day) return null;
  const { plans, priced, totalCents } = await load();
  if (!plans.length) return null;
  const items: AlertItem[] = plans.sort((a, b) => Number(b.review) - Number(a.review)).map(plan => {
    const meters = plan.meters.map(m => {
      const peak = m.peak === null ? "no data" : `${Math.round(m.peak)}% 7d peak`;
      const unused = m.facts ? `, avg ${Math.round(m.facts.unused)}% left over ${m.facts.cycles} cycles` : "";
      return `${cleanText(m.label, 30)} ${peak}${unused}`;
    });
    return {
      headline: cleanText(plan.label) + (plan.cents === null ? "" : ` · ${monthlyPrice(plan.cents)}/mo`),
      level: "ok", detail: [plan.advice, ...meters].join(" · "),
    };
  });
  const cost = priced ? ` · ${monthlyPrice(totalCents)}/mo for ${priced} of ${plans.length} plans` : "";
  const message: AlertMessage = {
    title: "Weekly subscription report" + cost, kind: "summary", level: "info", at: now, events: [], items,
  };
  return { message, marks: { warnings: {}, ...previous, weekly: day } };
}
