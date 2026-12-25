import { isProblem, lasted, needsAttention } from "@/lib/collectors/health";
import type { StatusState } from "@/components/ui";
import type { CollectorProviderStatus, FeedSnapshot } from "@/lib/types";
import type { ConfigFeed, ConfigPayload } from "../types";
import type { ProviderGuide } from "../providers";

type Secrets = ConfigPayload["secrets"];

const requiredFields = (guide: ProviderGuide): string[] =>
  guide.flag ? [guide.flag] : guide.fields.filter((field) => !field.optional).map((field) => field.key);

/**
 * "In use": it can report, or the user has begun to set it up. Everything else
 * belongs in the gallery, not in the list of what is tracked.
 */
export function inUse(source: string, guide: ProviderGuide | undefined, configured: readonly string[], secrets: Secrets): boolean {
  if (source === "manual" || configured.includes(source)) return true;
  return guide !== undefined && requiredFields(guide).some((key) => secrets[key]?.set);
}

export type FeedStatus = {
  state: StatusState;
  text: string;
  /** Something the user should open the row for. */
  attention: boolean;
};

const agoText = (at: number, now: number) => (now - at < 60_000 ? "just now" : `${lasted(now - at)} ago`);

/** One line on whether a feed reports, for its row. */
export function feedStatus(
  feed: Pick<ConfigFeed, "enabled" | "source" | "ghost">,
  { configured, health, reading, now }: {
    configured: boolean;
    health: CollectorProviderStatus | undefined;
    reading: Pick<FeedSnapshot, "checkedAt" | "from"> | undefined;
    now: number;
  },
): FeedStatus {
  const say = (state: StatusState, text: string, attention = false): FeedStatus => ({ state, text, attention });
  if (!feed.enabled) return say("off", "Off. Not collected, and on no screen");
  if (feed.source === "manual") return say("ok", "Counts what you log");
  // Its switch is on, yet it does not count as set up: the server found no agy to run.
  if (!configured && feed.source.startsWith("antigravity")) return say("warn", "agy is not installed on this server", true);
  if (!configured) return say("warn", "Setup is not finished", true);
  // Another computer reads it, so this server's own collector has nothing to say.
  if (reading?.from && reading.checkedAt !== undefined) return say("ok", `Read ${agoText(reading.checkedAt, now)} by ${reading.from}`);
  if (!health || health.code === "off" || health.code === "not-configured") return say("stale", "Waiting for its first check");
  if (health.code === "ok") return say("ok", `Working, read ${agoText(health.lastOkAt ?? health.checkedAt ?? now, now)}`);
  if (health.code === "paused") return say("stale", health.title);
  if (isProblem(health.code) && health.checkedAt === undefined) return say("stale", "Waiting for its first check");
  const attention = needsAttention(health, now);
  return say(attention ? "warn" : "stale", health.title, attention);
}
