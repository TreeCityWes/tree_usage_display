import type { FirmwareStatus } from "@/lib/boards";
import { boardView } from "@/lib/boards";
import { needsAttention } from "@/lib/collectors/health";
import { timeLabel, fromHhMm, spanWords } from "@/lib/day-clock";
import { findFace } from "@/lib/faces";
import { paletteName } from "@/lib/look-plans";
import type { CollectorStatus, Look } from "@/lib/types";
import type { ConfigPayload } from "./types";

export type SectionKey = "appearance" | "schedule" | "feeds" | "alerts" | "display" | "device" | "backup" | "account";
export type Summary = {
  /** One short line under the section's name. */
  text: string;
  /** Something here is waiting for the user, or is not what they would expect to see. */
  attention?: boolean;
};

const count = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;

const DESTINATIONS = ["WEBHOOK_URL", "WEBHOOK_URL_2", "WEBHOOK_URL_3", "TELEGRAM_BOT_TOKEN"];

/** What each settings section says about itself in the navigation. */
export function sectionSummaries({ config, collectors, boards, look, now }: {
  /** With the page's unsaved choices already in it. */
  config: ConfigPayload;
  collectors: CollectorStatus | null;
  boards: FirmwareStatus | null;
  look: Look;
  /** The server's clock, epoch ms. */
  now: number;
}): Record<SectionKey, Summary> {
  const { programme } = config;
  const h12 = config.clock?.h12 === true;

  const failing = new Set((collectors?.providers ?? []).filter((p) => needsAttention(p, now)).map((p) => p.id as string));
  const broken = config.feeds.filter((feed) => feed.enabled && failing.has(feed.source)).length;
  const ready = new Set(config.configuredSources ?? []);
  const shown = config.feeds.filter((feed) => feed.enabled && (feed.source === "manual" || ready.has(feed.source))).length;

  const targets = DESTINATIONS.filter((key) => config.secrets[key]?.set).length;
  const { onWarn, onCrit, onRecover, onReset, onStale } = config.alertPrefs ?? { onCrit: true };
  const events = [onWarn, onCrit, onRecover, onReset, onStale,
    config.alertPrefs?.telegramWeekly, config.alertPrefs?.telegramMorning, config.alertPrefs?.telegramEvening, config.alertPrefs?.telegramForecast].filter(Boolean).length;

  const views = (boards?.devices ?? []).map((device) => boardView(device, boards?.staged ?? null, now));
  const troubled = views.filter((view) => view.state === "crit" || view.state === "stale" || view.word === "Went back").length;

  const quiet = config.quiet;
  return {
    appearance: { text: `${findFace(look.face).name}, ${paletteName(look.theme, config.savedThemes)}` },
    schedule: {
      text:
        !programme || programme.mode === "off"
          ? "Off"
          : config.demo
            ? "Waiting for demo mode to end"
            : programme.mode === "schedule"
              ? `${count(programme.slots.length, "look")} a day`
              : `${count(programme.items.length, "look")}, ${spanWords(programme.everyMin)} each`,
    },
    feeds: broken > 0 ? { text: `${count(broken, "feed needs", "feeds need")} attention`, attention: true } : { text: shown ? `${count(shown, "feed")} working` : "None connected yet" },
    alerts: targets === 0 ? { text: "No messages sent" } : { text: events === 0 ? "Every event is off" : `Sent to ${count(targets, "place")}`, attention: events === 0 },
    display: config.demo
      ? { text: "Showing demo numbers", attention: true }
      : { text: quiet && quiet.start !== quiet.end ? `Dims at ${timeLabel(fromHhMm(quiet.start) ?? 0, h12)}` : "Always bright" },
    device: troubled > 0 ? { text: `${count(troubled, "display needs", "displays need")} a look`, attention: true } : { text: views.length ? `${count(views.length, "display")} connected` : "No small display seen" },
    backup: { text: "Save or restore settings" },
    account: { text: "Password and sessions" },
  };
}
