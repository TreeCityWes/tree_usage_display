import { configuredSources } from "@/lib/collectors/configured";
import { buildSnapshots, readingKeys } from "@/lib/quotas";
import { credential } from "@/lib/secrets";
import { readStore, writeStore } from "@/lib/store";
import {
  type FeedAlertState,
  type FeedSnapshot,
  type FeedSource,
  type Store,
} from "@/lib/types";

/**
 * Webhook alerts on level transitions. Server-only, and deliberately best-effort:
 * a dead webhook must never turn a successful collect run into a failed request.
 */

/** One message per feed per hour, whichever direction it moved. */
export const ALERT_COOLDOWN_MS = 60 * 60 * 1000;
const WEBHOOK_TIMEOUT_MS = 4000;

export type WebhookRequest = {
  body: string;
  contentType: string;
};

/** Discord wants `content`, ntfy takes the raw line, and `text` covers Slack and most others. */
export function webhookRequest(url: string, message: string): WebhookRequest {
  let host = "";
  let pathname = "";
  try {
    const parsed = new URL(url);
    host = parsed.hostname.toLowerCase();
    pathname = parsed.pathname.toLowerCase();
  } catch {
    // Unparseable URL: fall through to the generic JSON shape and let fetch reject it.
  }
  const discord =
    (host === "discord.com" || host.endsWith(".discord.com") || host.endsWith("discordapp.com")) &&
    pathname.startsWith("/api/webhooks");
  if (discord) return { body: JSON.stringify({ content: message }), contentType: "application/json" };
  if (host === "ntfy.sh" || host.endsWith(".ntfy.sh")) {
    return { body: message, contentType: "text/plain" };
  }
  return { body: JSON.stringify({ text: message }), contentType: "application/json" };
}

export async function sendWebhook(url: string, message: string): Promise<boolean> {
  const { body, contentType } = webhookRequest(url, message);
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": contentType },
      body,
      cache: "no-store",
      signal: AbortSignal.timeout(WEBHOOK_TIMEOUT_MS),
    });
    return res.ok;
  } catch {
    return false;
  }
}

/** The window a feed's worst reading came from, for the message body ("5H", "M", "W"…). */
function worstWindowCode(feed: FeedSnapshot): string {
  const worst = readingKeys(feed.windows).sort((a, b) => feed.windows[b].pct - feed.windows[a].pct)[0];
  return worst ? feed.windows[worst].code : "";
}

export function alertMessage(feed: FeedSnapshot, kind: "crit" | "recovered"): string {
  const pct = Math.round(feed.worstPct);
  const code = worstWindowCode(feed);
  const where = code ? ` (${code} window)` : "";
  return kind === "crit"
    ? `AI Usage Monitor: ${feed.label} at ${pct}%${where}`
    : `AI Usage Monitor: ${feed.label} recovered, now ${pct}%${where}`;
}

/** A feed that meters at least one window, with every metered window idle: it carries no reading at all. */
export function allIdle(feed: FeedSnapshot): boolean {
  const metered = Object.values(feed.windows).filter((w) => w.metered);
  return metered.length > 0 && metered.every((w) => w.idle === true);
}

export type PendingAlert = { feedId: string; message: string };

/**
 * Records each feed's level and returns the messages this run should send. The
 * hourly cooldown throttles repeat crit alerts only — a recovery is the all-clear
 * and always goes out on the transition. A crit held back by the cooldown is not
 * recorded, so if the feed is still crit when the hour is up it is sent then. With no webhook configured the levels are
 * still tracked, but the cooldown is left alone so adding a URL later does not
 * start out throttled. Unconfigured collector feeds are skipped the same way as
 * ghosts — they must not fire webhooks on stale seeded zeros.
 */
export function alertTransitions(
  store: Store,
  now: number,
  canSend = true,
  configured?: Set<FeedSource>,
): { alerts: Store["alerts"]; pending: PendingAlert[] } {
  const { feeds } = buildSnapshots(store, now, configured);
  const previous = store.alerts ?? {};
  const alerts: Record<string, FeedAlertState> = {};
  const pending: PendingAlert[] = [];

  for (const feed of feeds) {
    // Ghosts / disabled / unconfigured collectors are not a quota you can hit.
    if (!feed.enabled || feed.ghost || !feed.configured) {
      const kept = previous[feed.id];
      if (kept) alerts[feed.id] = kept;
      continue;
    }
    const prev = previous[feed.id];
    // Every metered window idle (a collector that reports its only window as not running): there is no reading, so
    // the snapshot's 0% and `ok` are placeholders, not a recovery. Keep the last alert state and send
    // nothing; the next live reading is then compared with the level the feed really had.
    if (allIdle(feed)) {
      if (prev) alerts[feed.id] = prev;
      continue;
    }
    const prevLevel = prev?.level ?? "ok";
    const notifiedAt = prev?.notifiedAt;
    const cooling = notifiedAt !== undefined && now - notifiedAt < ALERT_COOLDOWN_MS;
    const entered = feed.level === "crit" && prevLevel !== "crit";
    const recovered = feed.level === "ok" && prevLevel === "crit";

    if (canSend && (recovered || (entered && !cooling))) {
      pending.push({ feedId: feed.id, message: alertMessage(feed, entered ? "crit" : "recovered") });
      alerts[feed.id] = { level: feed.level, notifiedAt: now };
    } else if (canSend && entered && prev) {
      // Cooling. Recording `crit` here would hide the transition from every later run and lose the alert.
      alerts[feed.id] = prev;
    } else {
      alerts[feed.id] = { level: feed.level, ...(notifiedAt !== undefined ? { notifiedAt } : {}) };
    }
  }

  return { alerts, pending };
}

/**
 * Called after a collect run (and after /api/ingest writes): posts whatever
 * changed, then persists the new levels. A feed whose send failed keeps its
 * previous alert state, so the transition is redetected — and retried — on the
 * next run instead of silently burning the cooldown. Returns the messages it
 * tried to send, which is what the tests assert on.
 */
/** Serialize notify+persist so collect and ingest don't double-fire webhooks. */
let alertChain: Promise<unknown> = Promise.resolve();

function enqueueAlerts<T>(task: () => Promise<T>): Promise<T> {
  const run = alertChain.then(task, task);
  alertChain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

export async function notifyAlerts(now = Date.now()): Promise<string[]> {
  return enqueueAlerts(async () => {
    const url = await credential("WEBHOOK_URL");
    const [store, configured] = await Promise.all([readStore(), configuredSources()]);
    // Demo mode sends nothing, whoever asks (a collect that was already running, /api/ingest). The
    // levels are left as they were, so a transition is picked up once demo is switched off.
    if (store.demo) return [];
    const { alerts, pending } = alertTransitions(store, now, Boolean(url), configured);

    const failed = new Set<string>();
    if (url) {
      await Promise.all(
        pending.map(async ({ feedId, message }) => {
          if (!(await sendWebhook(url, message))) failed.add(feedId);
        }),
      );
    }

    await writeStore((current) => {
      const next: Record<string, FeedAlertState> = { ...alerts };
      for (const feedId of failed) {
        const prev = current.alerts?.[feedId];
        if (prev) next[feedId] = prev;
        else delete next[feedId];
      }
      return { ...current, alerts: next };
    });

    return pending.map(({ message }) => message);
  });
}
