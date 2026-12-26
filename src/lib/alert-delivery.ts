import { lookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";
import {
  cleanText,
  parseTarget,
  SERVICE_NAMES,
  webhookRequest,
  type AlertDeliveryResult,
  type AlertDestinationInfo,
  type AlertMessage,
  type AlertTarget,
} from "@/lib/alert-message";
import { credential, secretStatuses } from "@/lib/secrets";

/**
 * Where alerts go, and the one place that sends them. Server only.
 *
 * What the server may call. The addresses come from the admin (or the server's
 * environment), but an admin session should still not turn this server into a
 * way to reach things it should not:
 * - http and https only, always a POST with a body this app composed.
 * - Private, loopback and Tailscale addresses are allowed: an ntfy server or
 *   Home Assistant on the LAN, or on this machine, is a normal destination.
 * - Link-local, cloud metadata, multicast and unspecified addresses are refused,
 *   by literal address and by what the name resolves to.
 * - Redirects are not followed, so an allowed address cannot pass us on to
 *   another one.
 * - The answer's body is never shown, only its status, except Telegram's own
 *   description. So a wrong address cannot be used to read internal pages.
 * What remains: a name could resolve differently between our check and fetch's
 * own lookup. That would need a hostile DNS name typed in by the admin, and
 * gains one blind POST, so it is not worth a custom HTTP client.
 */

export const WEBHOOK_KEYS = ["WEBHOOK_URL", "WEBHOOK_URL_2", "WEBHOOK_URL_3"] as const;
export const TELEGRAM_KEY = "TELEGRAM";
const SEND_TIMEOUT_MS = 4000;
const TELEGRAM_HOST = "api.telegram.org";

const blocked = new BlockList();
blocked.addSubnet("0.0.0.0", 8, "ipv4");
blocked.addSubnet("169.254.0.0", 16, "ipv4");
blocked.addSubnet("224.0.0.0", 3, "ipv4");
// Metadata services that sit outside link-local: Alibaba Cloud, Azure's wire server, AWS over IPv6.
blocked.addAddress("100.100.100.200", "ipv4");
blocked.addAddress("168.63.129.16", "ipv4");
blocked.addAddress("fd00:ec2::254", "ipv6");
blocked.addAddress("::", "ipv6");
blocked.addSubnet("fe80::", 10, "ipv6");
blocked.addSubnet("ff00::", 8, "ipv6");

const BLOCKED_NAMES = new Set(["metadata.google.internal", "metadata.goog", "metadata"]);
/** Fixed public services: no reason to look them up first. */
const KNOWN_HOST = /(^|\.)(discord\.com|discordapp\.com|slack\.com|slack-gov\.com|ntfy\.sh|googleapis\.com|telegram\.org)$/;
export const BLOCKED_ADDRESS = "This server does not send alerts to that address. Use a web address or a device on your network.";

export function addressBlocked(address: string): boolean {
  const family = isIP(address);
  return family !== 0 && blocked.check(address, family === 6 ? "ipv6" : "ipv4");
}

/** Refuses the host outright, or resolves it and refuses what it points at. A failed lookup passes: fetch will report it. */
async function hostBlocked(url: string): Promise<boolean> {
  const host = new URL(url).hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (BLOCKED_NAMES.has(host)) return true;
  if (isIP(host)) return addressBlocked(host);
  if (KNOWN_HOST.test(host)) return false;
  const found = await lookup(host, { all: true }).catch(() => []);
  return found.some(({ address }) => addressBlocked(address));
}

export type Destination = {
  key: string;
  target?: AlertTarget;
  chatId?: string;
  threadId?: number;
  problem?: string;
};

/** Everything configured, including what is configured wrong. */
export async function destinations(): Promise<Destination[]> {
  const urls = await Promise.all(WEBHOOK_KEYS.map(async (key) => ({ key, url: await credential(key) })));
  const list = urls.flatMap(({ key, url }): Destination[] => {
    if (!url) return [];
    const target = parseTarget(url);
    if ("problem" in target) return [{ key, problem: target.problem }];
    const host = new URL(target.url).hostname.replace(/^\[|\]$/g, "");
    return [{ key, target, ...(addressBlocked(host) || BLOCKED_NAMES.has(host) ? { problem: BLOCKED_ADDRESS } : {}) }];
  });

  const [token, chatId] = await Promise.all([credential("TELEGRAM_BOT_TOKEN"), credential("TELEGRAM_CHAT_ID")]);
  const topic = process.env.TELEGRAM_THREAD_ID?.trim();
  const threadId = topic && topic !== "1" ? Number(topic) : undefined;
  if (token || chatId) {
    // Only a well-formed token goes into the path, so it cannot point the request anywhere else.
    const problem = !token
      ? "Add the bot token as well."
      : !chatId
        ? "Add the chat ID as well."
        : !/^\d{3,}:[A-Za-z0-9_-]{20,}$/.test(token)
          ? "The bot token should look like 123456789:AbC… Copy it again from @BotFather."
          : !/^(-?\d{1,20}|@[A-Za-z0-9_]{4,64})$/.test(chatId)
            ? "The chat ID should be a number, or a channel name that starts with @."
            : topic && (!/^[1-9]\d*$/.test(topic) || !Number.isSafeInteger(Number(topic)))
              ? "Telegram topic ID must be a positive integer."
              : undefined;
    list.push({
      key: TELEGRAM_KEY,
      chatId,
      threadId,
      ...(problem ? { problem } : {}),
      target: { service: "telegram", host: TELEGRAM_HOST, url: problem ? `https://${TELEGRAM_HOST}/` : `https://${TELEGRAM_HOST}/bot${token}/sendMessage` },
    });
  }
  return list;
}

/** What the settings page may see: never the address itself. */
export async function destinationInfo(): Promise<AlertDestinationInfo[]> {
  const [list, secrets] = await Promise.all([destinations(), secretStatuses()]);
  return list.map(({ key, target, problem }) => ({
    key,
    service: target?.service ?? "json",
    host: target?.host ?? "",
    ...(problem ? { problem } : {}),
    env: key === TELEGRAM_KEY
      ? secrets.TELEGRAM_BOT_TOKEN?.source === "env" || secrets.TELEGRAM_CHAT_ID?.source === "env"
      : secrets[key]?.source === "env",
  }));
}

export type SendResult = AlertDeliveryResult & { retryAfterMs?: number };

const NETWORK_ERRORS: Record<string, string> = {
  ENOTFOUND: "The server name could not be found. Check the address and this server's internet connection.",
  EAI_AGAIN: "The server name could not be looked up right now. Check this server's internet connection.",
  ECONNREFUSED: "Nothing answered at that address. Check the port, and that the service is running.",
  ECONNRESET: "The connection was cut off before the message was accepted.",
  EHOSTUNREACH: "That address cannot be reached from this server.",
  ENETUNREACH: "That address cannot be reached from this server.",
};

function networkDetail(error: unknown): string {
  if (error instanceof Error && error.name === "TimeoutError") return `No answer within ${SEND_TIMEOUT_MS / 1000} seconds.`;
  const cause = (error as { cause?: { code?: unknown } } | null)?.cause;
  const code = typeof cause?.code === "string" ? cause.code : "";
  if (/CERT|SSL|TLS/.test(code)) return "The connection is not trusted: its security certificate was rejected.";
  return NETWORK_ERRORS[code] ?? "The message could not be sent. Check the address and that the service is running.";
}

function statusDetail(status: number, name: string): string {
  if (status >= 300 && status < 400) return "The address redirects somewhere else. Use the final address instead.";
  if (status === 401 || status === 403) return `${name} refused the message (${status}). Check the address and any access token in it.`;
  if (status === 404 || status === 410) return `${name} does not know this address (${status}). It may have been deleted; create a new one.`;
  if (status === 429) return `${name} says too many messages were sent (429). It will be tried again later.`;
  if (status >= 500) return `${name} had a problem of its own (${status}).`;
  return `${name} did not accept the message (${status}).`;
}

function timeout<T>(ms: number, work: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new DOMException("Timed out", "TimeoutError")), ms);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

/** Never throws and never takes longer than SEND_TIMEOUT_MS. */
export async function send(destination: Destination, message: AlertMessage): Promise<SendResult> {
  const { key, target, problem } = destination;
  const service = target?.service ?? "json";
  const failed = (detail: string, extra: Partial<SendResult> = {}): SendResult => ({ key, service, ok: false, detail, ...extra });
  if (problem || !target) return failed(problem ?? "This destination is not set up.");
  const name = service === "json" ? "The service" : SERVICE_NAMES[service];

  try {
    return await timeout(
      SEND_TIMEOUT_MS,
      (async () => {
        if (await hostBlocked(target.url)) return failed(BLOCKED_ADDRESS);
        const request = webhookRequest(target, message, destination.chatId, destination.threadId);
        const res = await fetch(target.url, {
          method: "POST",
          headers: { ...request.headers, ...(target.authorization ? { authorization: target.authorization } : {}) },
          body: request.body,
          cache: "no-store",
          redirect: "manual",
          signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
        });
        if (res.ok) {
          void res.body?.cancel().catch(() => undefined);
          return { key, service, ok: true, detail: `${name} accepted the message.`, status: res.status };
        }
        let detail = statusDetail(res.status, name);
        if (service === "telegram") {
          const answer = (await res.json().catch(() => null)) as { description?: unknown } | null;
          const said = cleanText(answer?.description, 120);
          if (said) detail = `Telegram answered: ${said}.`;
        } else {
          void res.body?.cancel().catch(() => undefined);
        }
        const wait = Number(res.headers.get("retry-after"));
        return failed(detail, {
          status: res.status,
          ...(res.status === 429 && Number.isFinite(wait) && wait > 0 ? { retryAfterMs: Math.min(wait, 3600) * 1000 } : {}),
        });
      })(),
    );
  } catch (error) {
    return failed(networkDetail(error));
  }
}
