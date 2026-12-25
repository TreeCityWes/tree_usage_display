import { classifyHttp, networkCode, parseRetryAfter } from "@/lib/collectors/health";
import { credential } from "@/lib/secrets";
import type { FixStep, HealthCode } from "@/lib/types";

const SECRET_RE =
  /(Bearer\s+)\S+|(sk-kimi-[A-Za-z0-9_-]+)|(sk-ant[A-Za-z0-9_-]*)|(sk-[A-Za-z0-9_-]+)|(oc_sk_[A-Za-z0-9_-]+)|(sk_[A-Za-z0-9_]+)|(github_pat_[A-Za-z0-9_]+)|(gh[opsur]_[A-Za-z0-9_]+)|(xai-(?:token-)?[A-Za-z0-9_-]{8,})|(user_[A-Za-z0-9]+(?:%3A%3A|::)\S+)|(eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)?)|((?=[A-Za-z_-]*\d)[A-Za-z0-9_-]{40,})/gi;

/** Long enough for any provider's explanation, short enough for a status line. */
const DETAIL_MAX = 300;

export function sanitizeError(message: string) {
  return message.replace(SECRET_RE, "[redacted]").replace(/[A-Za-z]:\\Users\\[^\\]+/g, "~");
}

/** Removes the given values wherever they appear, whole or URL-encoded. Very short ones are left: they would eat ordinary words. */
export function redactValues(text: string, values: Iterable<string>): string {
  let out = text;
  for (const value of values) {
    for (const form of new Set([value, encodeURIComponent(value)])) {
      if (form.length >= 6) out = out.split(form).join("[redacted]");
    }
  }
  return out;
}

/** The credentials a request carries, so a provider that echoes one back cannot put it on a screen. */
function sentSecrets(headers: RequestInit["headers"]): string[] {
  const out: string[] = [];
  new Headers(headers).forEach((value, name) => {
    if (!/^(authorization|cookie|.*(key|token).*)$/i.test(name)) return;
    for (const part of value.split(/[\s;]+/)) {
      const bare = part.replace(/^[A-Za-z0-9_.-]+=(?=.)/, "");
      if (/^(bearer|basic)$/i.test(bare)) continue;
      out.push(bare);
      try {
        out.push(decodeURIComponent(bare));
      } catch {
        // Not URL-encoded.
      }
    }
  });
  return out;
}

export type CollectorErrorExtra = {
  /** Why it failed. Worked out from `status` when left out. */
  code?: HealthCode;
  /** From the provider's Retry-After. */
  retryAfterMs?: number;
  title?: string;
  fix?: FixStep[];
};

export class CollectorError extends Error {
  status?: number;
  code: HealthCode;
  retryAfterMs?: number;
  title?: string;
  fix?: FixStep[];
  constructor(message: string, status?: number, extra: CollectorErrorExtra = {}) {
    super(sanitizeError(message).slice(0, DETAIL_MAX));
    this.status = status;
    this.code = extra.code ?? (status === undefined ? "unknown" : classifyHttp(status));
    this.retryAfterMs = extra.retryAfterMs;
    this.title = extra.title;
    this.fix = extra.fix;
  }
}

/** Any thrown value as a CollectorError. A failed or aborted fetch becomes `network`. */
export function toCollectorError(err: unknown, timeoutMs?: number): CollectorError {
  if (err instanceof CollectorError) return err;
  if (err instanceof Error && (err.name === "AbortError" || err.name === "TimeoutError")) {
    return new CollectorError(`Timed out${timeoutMs ? ` after ${timeoutMs}ms` : ""}`, undefined, { code: "network" });
  }
  // "Headers.append: "Bearer <the whole key>" is an invalid header value." With the key broken by the
  // line break that made it invalid, no redaction can be trusted to find all of it.
  if (err instanceof TypeError && /header value|ByteString/i.test(err.message)) {
    return new CollectorError("The saved key has a line break or another character that no key contains. Paste it again.", undefined, {
      code: "key-rejected",
    });
  }
  const node = networkCode(err);
  const message = err instanceof Error && err.message ? err.message : "Request failed";
  return new CollectorError(node && !message.includes(node) ? `${message} (${node})` : message, undefined, {
    // undici reports every connection failure as TypeError "fetch failed", with or without a cause.
    code: node || (err instanceof TypeError && err.message === "fetch failed") ? "network" : "unknown",
  });
}

/**
 * For `.catch()` on a fetchJson call: swaps the vendor's raw error for one
 * sentence on what to do, by HTTP status. The cause and any Retry-After are
 * kept. Any other failure passes through, a rate limit sent as 403 included.
 */
export function withAdvice(advice: Partial<Record<number, string>>): (err: unknown) => never {
  return (err) => {
    if (!(err instanceof CollectorError) || err.status === undefined || err.code === "rate-limited") throw err;
    const text = advice[err.status];
    throw text ? new CollectorError(text, err.status, { code: err.code, retryAfterMs: err.retryAfterMs }) : err;
  };
}

export async function fetchJson(
  url: string,
  init: RequestInit = {},
  timeoutMs = 8000,
): Promise<{ status: number; json: unknown }> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, cache: "no-store", signal: ctrl.signal });
    const json = await res.json().catch((err: unknown) => {
      // A body that never finished is a timeout; one that is not JSON is the collector's to judge.
      if (ctrl.signal.aborted) throw err;
      return null;
    });
    if (!res.ok) {
      const fromBody =
        json && typeof json === "object" && "error" in json
          ? JSON.stringify((json as { error: unknown }).error)
          : res.statusText;
      const message = redactValues(`${res.status} ${fromBody || "request failed"}`, sentSecrets(init.headers));
      throw new CollectorError(message, res.status, {
        // GitHub, for one, sends 403 when its hourly allowance is used up.
        code: res.status === 403 && res.headers?.get("x-ratelimit-remaining") === "0" ? "rate-limited" : classifyHttp(res.status, json),
        retryAfterMs: parseRetryAfter(res.headers?.get("retry-after"), Date.now()),
      });
    }
    return { status: res.status, json };
  } catch (err) {
    throw toCollectorError(err, timeoutMs);
  } finally {
    clearTimeout(timer);
  }
}

export function env(name: string) {
  const value = process.env[name]?.trim();
  return value ? value : undefined;
}

/**
 * Credential lookup for collectors: process.env first, then the file-backed
 * store written by /config. Async because the store lives on disk.
 */
export function cred(name: string): Promise<string | undefined> {
  return credential(name);
}

export function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

export function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

export function num(value: unknown): number | null {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  return Number.isFinite(n) ? n : null;
}
