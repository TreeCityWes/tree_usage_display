import type { AlertLevel } from "@/lib/types";

/**
 * What an alert says and how each service wants it. No server imports: the
 * settings page draws its preview with the same functions the server sends with.
 */

export type AlertKind = "crit" | "warn" | "recover" | "reminder" | "reset" | "stale";

/** One thing that happened to one feed. Labels, codes and reasons are already cleaned (cleanText). */
export type AlertEvent = {
  kind: AlertKind;
  feedId: string;
  label: string;
  /** When it was noticed, epoch ms. */
  at: number;
  /** Percent of the limit now. */
  pct?: number;
  /** Percent before a reset. */
  was?: number;
  /** Meter label: "5H", "W", "BAL". Missing when the feed has no reading. */
  code?: string;
  /** "$4.00 left", "$92.10 of $100". */
  amount?: string;
  /** When the window resets, epoch ms. Missing when the provider gives none. */
  resetAt?: number;
  /** Stale only: the last good reading, epoch ms; missing when there never was one. */
  lastOkAt?: number;
  /** Stale only: what the collector says is wrong. */
  reason?: string;
};

export type AlertItem = { headline: string; detail: string; level: AlertLevel };

export type AlertMessage = {
  kind: "alert" | "summary" | "test";
  level: AlertLevel | "info";
  /** One line that makes sense on its own, for a lock screen. */
  title: string;
  items: AlertItem[];
  events: AlertEvent[];
  /** Epoch ms. */
  at: number;
};

export type AlertDeliveryResult = {
  /** Destination key: a secret name, or "TELEGRAM". */
  key: string;
  service: AlertService;
  ok: boolean;
  /** Plain words: what happened and what to do. Never holds the address or a token. */
  detail: string;
  status?: number;
};

/** One line of "recent alerts". */
export type AlertLogEntry = {
  id: string;
  at: number;
  kind: AlertMessage["kind"];
  level: AlertMessage["level"];
  title: string;
  items: AlertItem[];
  /**
   * held: waiting for quiet hours to end. summary: went out in the summary since.
   * none: no destination was set up. partial: some destinations got it.
   */
  status: "sent" | "partial" | "failed" | "held" | "summary" | "none";
  /** Delivery attempts, when more than one. */
  attempts?: number;
  results: AlertDeliveryResult[];
};

export type AlertDestinationInfo = {
  key: string;
  service: AlertService;
  /** Host only: the path and query are the secret part. */
  host: string;
  /** Why nothing can be sent there, if so. */
  problem?: string;
  /** Set in the server environment, so it cannot be changed from the browser. */
  env: boolean;
};

/** GET /api/alerts. */
export type AlertsPayload = {
  now: number;
  /** Newest first, at most 50. */
  log: AlertLogEntry[];
  destinations: AlertDestinationInfo[];
  /** Alerts waiting for quiet hours to end. */
  held: number;
  quietNow: boolean;
};

/** POST /api/alerts/test. */
export type AlertTestPayload = { ok: boolean; results: AlertDeliveryResult[] };

export const APP_NAME = "AI Usage Monitor";
export const ITEMS_SHOWN = 10;
const LABEL_LENGTH = 48;
export const REASON_LENGTH = 200;

/** Control, zero-width, bidirectional and line-separator characters. */
const UNPRINTABLE = /[\u0000-\u001f\u007f-\u009f\u00ad\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]+/g;

/**
 * Feed names, meter codes and provider errors come from outside: one line, no
 * control or direction characters, no clickable links, and a length limit.
 */
export function cleanText(value: unknown, max = LABEL_LENGTH): string {
  if (typeof value !== "string") return "";
  const text = value.replace(UNPRINTABLE, " ").replace(/\b[a-z][a-z0-9+.-]*:\/\//gi, "").replace(/\s+/g, " ").trim();
  const chars = [...text];
  return chars.length > max ? `${chars.slice(0, max - 1).join("").trimEnd()}…` : text;
}

const LIMIT_NAMES: Record<string, string> = {
  "5H": "5-hour limit",
  H: "hourly limit",
  D: "daily limit",
  W: "weekly limit",
  M: "monthly limit",
  BAL: "balance",
};

/** "5H" as "5-hour limit". */
export function limitName(code: string): string {
  return LIMIT_NAMES[code] ?? `${code} limit`;
}

/** "2 h 10 min", "3 d 4 h", "under a minute". */
export function duration(ms: number): string {
  const minutes = Math.round(Math.max(0, ms) / 60_000);
  if (minutes < 1) return "under a minute";
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return minutes % 60 ? `${hours} h ${minutes % 60} min` : `${hours} h`;
  const days = Math.floor(hours / 24);
  return hours % 24 ? `${days} d ${hours % 24} h` : `${days} d`;
}

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Local time of `at`, with the day when it is not today: "14:30", "Fri 14:30", "Fri 8 Jan 14:30". */
export function clockTime(at: number, now: number, h12 = false): string {
  const d = new Date(at);
  const minutes = String(d.getMinutes()).padStart(2, "0");
  const time = h12
    ? `${d.getHours() % 12 || 12}:${minutes} ${d.getHours() < 12 ? "AM" : "PM"}`
    : `${String(d.getHours()).padStart(2, "0")}:${minutes}`;
  if (d.toDateString() === new Date(now).toDateString()) return time;
  const day = DAYS[d.getDay()];
  return Math.abs(at - now) < 6 * 24 * 3600_000 ? `${day} ${time}` : `${day} ${d.getDate()} ${MONTHS[d.getMonth()]} ${time}`;
}

export const KIND_LEVEL: Record<AlertKind, AlertLevel> = {
  crit: "crit",
  reminder: "crit",
  warn: "warn",
  stale: "warn",
  recover: "ok",
  reset: "ok",
};

/** "Claude at 92% of its 5-hour limit". */
export function headline(event: AlertEvent): string {
  const { label } = event;
  const of = event.code ? ` of its ${limitName(event.code)}${event.code === "BAL" ? " used" : ""}` : "";
  switch (event.kind) {
    case "crit":
    case "warn":
      return `${label} at ${event.pct}%${of}`;
    case "reminder":
      return `${label} still at ${event.pct}%${of}`;
    case "recover":
      return `${label} recovered, now ${event.pct}%${of}`;
    case "reset":
      return `${label}'s ${limitName(event.code ?? "")} has reset`;
    case "stale":
      return event.lastOkAt === undefined ? `No readings from ${label} yet` : `No readings from ${label} for ${duration(event.at - event.lastOkAt)}`;
  }
}

/** The second line: money, what it was before, when it resets, or why it went quiet. */
export function detail(event: AlertEvent, h12 = false): string {
  if (event.kind === "stale") return event.reason ? sentence(event.reason) : "The numbers on the screens are out of date.";
  const parts: string[] = [];
  if (event.kind === "reset") parts.push(`It was at ${event.was}% and is now at ${event.pct}%.`);
  if (event.amount) parts.push(`${event.amount}.`);
  if (event.resetAt !== undefined && event.resetAt > event.at) {
    const time = clockTime(event.resetAt, event.at, h12);
    const when = /^\d/.test(time) ? `at ${time}` : time;
    parts.push(`${event.kind === "reset" ? "Next reset" : "Resets"} ${when}, in ${duration(event.resetAt - event.at)}.`);
  }
  return parts.join(" ");
}

function sentence(text: string): string {
  return /[.!?…]$/.test(text) ? text : `${text}.`;
}

const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** Several events in one run are one message. */
export function composeAlert(events: AlertEvent[], at: number, h12 = false): AlertMessage {
  const items = events.map((event) => ({ headline: headline(event), detail: detail(event, h12), level: KIND_LEVEL[event.kind] }));
  const names = [...new Set(events.map((event) => event.label))];
  const who = names.length > 3 ? `${names.slice(0, 2).join(", ")} and ${names.length - 2} more` : names.join(", ");
  return {
    kind: "alert",
    level: worst(items),
    title: items.length === 1 ? items[0].headline : `${count(items.length, "usage update")}: ${who}`,
    items,
    events,
    at,
  };
}

/**
 * What was held through quiet hours, oldest first, each line with its time.
 * `nowPct` adds today's number where a high reading has since come down.
 */
export function composeSummary(
  events: AlertEvent[],
  at: number,
  h12 = false,
  nowPct: (event: AlertEvent) => number | undefined = () => undefined,
): AlertMessage {
  const sorted = [...events].sort((a, b) => a.at - b.at);
  const items = sorted.map((event) => {
    const pct = event.kind === "crit" || event.kind === "warn" ? nowPct(event) : undefined;
    return {
      headline: `${clockTime(event.at, at, h12)}: ${headline(event)}${pct !== undefined && pct !== event.pct ? `, now ${pct}%` : ""}`,
      detail: event.at === at ? detail(event, h12) : event.kind === "stale" && event.reason ? sentence(event.reason) : "",
      level: KIND_LEVEL[event.kind],
    };
  });
  return {
    kind: "summary",
    level: worst(items),
    title: `${count(items.length, "alert")} held during quiet hours`,
    items,
    events: sorted,
    at,
  };
}

export function composeTest(at: number): AlertMessage {
  return {
    kind: "test",
    level: "info",
    title: "Test message, nothing is wrong",
    items: [{ headline: "Test message, nothing is wrong", detail: "You sent this from the settings page. Real alerts will arrive here.", level: "ok" }],
    events: [],
    at,
  };
}

function worst(items: AlertItem[]): AlertLevel {
  return items.some((i) => i.level === "crit") ? "crit" : items.some((i) => i.level === "warn") ? "warn" : "ok";
}

/** The body under the title: a detail line for one item, a list for several. */
export function bodyLines(message: Pick<AlertMessage, "kind" | "items">): string[] {
  if (message.items.length === 1 && message.kind !== "summary") return message.items[0].detail ? [message.items[0].detail] : [];
  const shown = message.items.slice(0, ITEMS_SHOWN).map((i) => `- ${i.headline}.${i.detail ? ` ${i.detail}` : ""}`);
  return message.items.length > ITEMS_SHOWN ? [...shown, `And ${message.items.length - ITEMS_SHOWN} more on the dashboard.`] : shown;
}

/** The whole message as plain text, named so it is recognisable in a shared channel. */
export function messageText(message: AlertMessage): string {
  const [first, ...rest] = bodyLines(message);
  const single = message.items.length === 1 && message.kind !== "summary";
  if (single) return `${APP_NAME}: ${message.title}.${first ? ` ${first}` : ""}`;
  return [`${APP_NAME}: ${message.title}`, first, ...rest].filter(Boolean).join("\n");
}

// ---------------------------------------------------------------------------
// Services

export type AlertService = "discord" | "slack" | "ntfy" | "telegram" | "googlechat" | "json";

export const SERVICE_NAMES: Record<AlertService, string> = {
  discord: "Discord",
  slack: "Slack",
  ntfy: "ntfy",
  telegram: "Telegram",
  googlechat: "Google Chat",
  json: "Other webhook",
};

export type AlertTarget = {
  service: AlertService;
  /** What to POST to. Holds the secret. */
  url: string;
  host: string;
  /** From `user:password@` in the address, which fetch refuses to send itself. */
  authorization?: string;
};

function serviceFor(host: string, pathname: string): AlertService {
  if (/(^|\.)discord(app)?\.com$/.test(host) && /^\/api\/(v\d+\/)?webhooks(\/|$)/.test(pathname)) return "discord";
  if (host === "hooks.slack.com" || host === "hooks.slack-gov.com") return "slack";
  if (host === "chat.googleapis.com") return "googlechat";
  // Self-hosted ntfy is usually ntfy.<domain>; any other name can say so with ntfy:// (see parseTarget).
  if (host === "ntfy.sh" || host.endsWith(".ntfy.sh") || host.split(".")[0] === "ntfy") return "ntfy";
  return "json";
}

/**
 * A webhook address as typed. `ntfy://host/topic` (or `ntfys://` for https) marks
 * an ntfy server whose name does not give it away, such as one at a LAN address.
 */
export function parseTarget(raw: string): AlertTarget | { problem: string } {
  const text = raw.trim();
  const scheme = /^ntfy(s?):\/\//i.exec(text);
  let parsed: URL;
  try {
    parsed = new URL(scheme ? `http${scheme[1]}://${text.slice(scheme[0].length)}` : text);
  } catch {
    return { problem: "This is not a complete web address. It should start with https:// or http://." };
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return { problem: "Only https:// and http:// addresses can be used." };
  }
  const host = parsed.hostname.toLowerCase().replace(/\.$/, "");
  const service = scheme ? "ntfy" : serviceFor(host, parsed.pathname.toLowerCase());
  if (service === "ntfy" && !/^\/[^/]+\/?$/.test(parsed.pathname)) {
    return { problem: "Add the ntfy topic to the end of the address, like https://ntfy.sh/my-topic." };
  }
  let authorization: string | undefined;
  if (parsed.username || parsed.password) {
    const pair = `${decode(parsed.username)}:${decode(parsed.password)}`;
    authorization = `Basic ${base64(pair)}`;
    parsed.username = "";
    parsed.password = "";
  }
  return { service, url: parsed.href, host: parsed.host, ...(authorization ? { authorization } : {}) };
}

function decode(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

function base64(text: string): string {
  return btoa(String.fromCharCode(...new TextEncoder().encode(text)));
}

/** Header values must be plain ASCII; ntfy decodes RFC 2047 for the rest. */
function headerText(text: string): string {
  return /^[\x20-\x7e]*$/.test(text) ? text : `=?UTF-8?B?${base64(text)}?=`;
}

/** Discord markdown is live in embeds and content, so names and errors are escaped. */
export function escapeDiscord(text: string): string {
  return text.replace(/[\\*_~`|<>#[\]()@]/g, "\\$&");
}

/** Slack's `text` reads <...> as links and mentions. */
export function escapeSlack(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

/** ntfy turns a message over 4096 bytes into an attachment. */
function cutBytes(text: string, max: number): string {
  const bytes = new TextEncoder().encode(text);
  // A cut through a character decodes as U+FFFD at the end, which is dropped.
  return bytes.length > max ? `${new TextDecoder().decode(bytes.slice(0, max - 3)).replace(/\ufffd+$/, "")}…` : text;
}

const DISCORD_COLOR: Record<AlertMessage["level"], number> = { crit: 0xe5484d, warn: 0xf5a623, ok: 0x30a46c, info: 0x5b8def };
/** ntfy: 4 makes a sound and stays on top, 3 is normal. */
const NTFY_PRIORITY: Record<AlertMessage["level"], number> = { crit: 4, warn: 3, ok: 3, info: 3 };
const NTFY_TAG: Record<AlertMessage["level"], string> = { crit: "rotating_light", warn: "warning", ok: "white_check_mark", info: "bell" };

export type WebhookRequest = { headers: Record<string, string>; body: string };

/** The request for one service. Every service gets the number, the window and the reset time. */
export function webhookRequest(target: Pick<AlertTarget, "service" | "url">, message: AlertMessage, chatId = "", threadId?: number): WebhookRequest {
  const json = (body: unknown): WebhookRequest => ({ headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const lines = bodyLines(message);
  switch (target.service) {
    case "discord":
      return json({
        content: cut(escapeDiscord(`${APP_NAME}: ${message.title}`), 2000),
        embeds: lines.length
          ? [
              {
                description: cut(lines.map((l) => (l.startsWith("- ") ? `- ${escapeDiscord(l.slice(2))}` : escapeDiscord(l))).join("\n"), 4000),
                color: DISCORD_COLOR[message.level],
                timestamp: new Date(message.at).toISOString(),
              },
            ]
          : [],
        // A feed called "@everyone" must not ping anyone.
        allowed_mentions: { parse: [] },
      });
    case "slack":
      return json({
        text: escapeSlack(messageText(message)),
        // plain_text, so nothing in a name or an error is read as markup.
        blocks: [
          { type: "header", text: { type: "plain_text", text: cut(message.title, 150), emoji: false } },
          ...(lines.length ? [{ type: "section", text: { type: "plain_text", text: cut(lines.join("\n"), 3000), emoji: false } }] : []),
          { type: "context", elements: [{ type: "plain_text", text: APP_NAME, emoji: false }] },
        ],
      });
    case "ntfy": {
      // ntfy also takes these from the address (?priority=2); what the user wrote there wins.
      const query = new URL(target.url).searchParams;
      const own = (...names: string[]) => names.some((name) => query.has(name));
      return {
        headers: {
          "content-type": "text/plain; charset=utf-8",
          ...(own("title", "x-title", "t") ? {} : { title: headerText(cut(message.title, 200)) }),
          ...(own("priority", "x-priority", "prio", "p") ? {} : { priority: String(NTFY_PRIORITY[message.level]) }),
          ...(own("tags", "x-tags", "tag", "ta") ? {} : { tags: NTFY_TAG[message.level] }),
        },
        body: cutBytes(lines.join("\n") || message.title, 4000),
      };
    }
    case "telegram":
      // No parse_mode: Telegram shows the text as it is.
      return json({
        chat_id: chatId,
        ...(threadId ? { message_thread_id: threadId } : {}),
        text: cut("📊 Usage Monitor — " + messageText(message), 4000),
        link_preview_options: { is_disabled: true },
      });
    case "googlechat":
      // Google Chat rejects fields it does not know.
      return json({ text: cut(messageText(message), 4000) });
    case "json":
      return json({
        text: messageText(message),
        title: message.title,
        kind: message.kind,
        level: message.level,
        events: message.events.slice(0, 50).map((e) => ({
          kind: e.kind,
          feed: e.feedId,
          label: e.label,
          at: new Date(e.at).toISOString(),
          ...(e.pct !== undefined ? { percent: e.pct } : {}),
          ...(e.code ? { window: e.code } : {}),
          ...(e.resetAt !== undefined ? { resetsAt: new Date(e.resetAt).toISOString() } : {}),
          ...(e.reason ? { reason: e.reason } : {}),
        })),
      });
  }
}
