import { readFile } from "node:fs/promises";
import { cliLoginFile } from "@/lib/collectors/cli-login";
import { classifyHttp, parseRetryAfter } from "@/lib/collectors/health";
import { CollectorError, asRecord, cred, fetchJson, num, toCollectorError } from "@/lib/collectors/http";
import type { AdapterResult, CollectorWindows } from "@/lib/collectors/types";

/**
 * SuperGrok / X Premium subscription usage via the local Grok CLI login — the
 * same opt-in, local-login pattern as the Claude and Codex collectors. This is
 * the consumer subscription's shared *weekly usage pool* (spanning Chat, Build,
 * Imagine, Voice and the API), a different product from the `grok` feed, which
 * reads the xAI developer API's prepaid balance via a management key.
 *
 * Endpoint (authenticated, undocumented — the one the Grok CLI/tooling uses):
 *   GET https://cli-chat-proxy.grok.com/v1/billing?format=credits
 * Like the Codex collector this NEVER refreshes the token — it only reads the
 * one `grok login` already wrote. An expired token is reported, not renewed.
 */

const BILLING_URL = "https://cli-chat-proxy.grok.com/v1/billing";

/**
 * The CLI's auth file has changed shape over versions, so look for the bearer
 * token under any of the field names it has used rather than assuming `key`.
 */
const TOKEN_PATHS: string[][] = [
  ["key"],
  ["token"],
  ["access_token"],
  ["accessToken"],
  ["tokens", "access_token"],
  ["oauth", "access_token"],
  ["credentials", "access_token"],
  ["auth", "token"],
];

function tokenInRecord(rec: Record<string, unknown> | null): string | null {
  if (!rec) return null;
  for (const keys of TOKEN_PATHS) {
    let node: unknown = rec;
    for (const k of keys) node = asRecord(node)?.[k];
    if (typeof node === "string" && node.trim()) return node.trim();
  }
  return null;
}

/**
 * The bearer token, whether it sits at the root or — as the current CLI writes
 * it — nested inside a per-account wrapper keyed by "<issuer>::<accountId>".
 */
export function pickGrokToken(raw: unknown): string | null {
  const root = asRecord(raw);
  if (!root) return null;
  const direct = tokenInRecord(root);
  if (direct) return direct;
  for (const value of Object.values(root)) {
    const nested = tokenInRecord(asRecord(value));
    if (nested) return nested;
  }
  return null;
}

/** The account wrapper that actually holds the token, so its expiry rides along. */
function grokAccount(raw: unknown): Record<string, unknown> | null {
  const root = asRecord(raw);
  if (!root) return null;
  if (tokenInRecord(root)) return root;
  for (const value of Object.values(root)) {
    const rec = asRecord(value);
    if (tokenInRecord(rec)) return rec;
  }
  return null;
}

function expiryMs(rec: Record<string, unknown>): number | null {
  const raw = rec.expires_at ?? rec.expiresAt;
  if (typeof raw === "string") {
    const ms = Date.parse(raw);
    return Number.isFinite(ms) ? ms : null;
  }
  const n = num(raw);
  if (n === null || n <= 0) return null;
  return n < 1e12 ? n * 1000 : n;
}

async function readGrokToken(): Promise<{ token: string; expiresAt: number | null } | { error: string } | null> {
  let raw: unknown;
  try {
    raw = JSON.parse(await readFile(cliLoginFile("grok"), "utf8"));
  } catch {
    return null; // no login file
  }
  const account = grokAccount(raw);
  const token = account ? tokenInRecord(account) : null;
  if (!account || !token) {
    const fields = Object.keys(asRecord(raw) ?? {}).slice(0, 8).join(", ");
    return { error: `Grok login found but no token field recognized (saw: ${fields || "none"}).` };
  }
  return { token, expiresAt: expiryMs(account) };
}

function resetFrom(value: unknown): number | undefined {
  if (typeof value === "string") {
    const ms = Date.parse(value);
    return Number.isFinite(ms) ? ms : undefined;
  }
  const n = num(value);
  if (n === null || n <= 0) return undefined;
  return n < 1e12 ? n * 1000 : n; // tolerate epoch seconds
}

// --- Consumer weekly pool: grok.com Build-billing gRPC-Web RPC ----------------
// The SuperGrok / X Premium weekly usage pool is not on the cli-chat-proxy
// billing surface (that is metered dollars). It comes from GetGrokCreditsConfig,
// a gRPC-Web/protobuf call the Grok CLI itself makes. No public .proto, so we
// scan the protobuf generically for the two fields we need — field mapping cross-
// checked against xai-org/grok-build and raycast's agent-usage parser:
//   credit_usage_percent → a float32 (0-100) at path [1,1]; proto3 omits it at 0.
//   period end (reset)    → a varint Unix-seconds timestamp at path [1,5,1].
const CONSUMER_URL = "https://grok.com/grok_api_v2.GrokBuildBilling/GetGrokCreditsConfig";

function readVarint(buf: Uint8Array, i: number): [number, number] {
  let shift = 0;
  let result = 0;
  let pos = i;
  while (pos < buf.length) {
    const b = buf[pos++];
    result += (b & 0x7f) * 2 ** shift;
    if ((b & 0x80) === 0) return [result, pos];
    shift += 7;
    if (shift > 63) break;
  }
  throw new Error("bad varint");
}

type ProtoScan = { fixed32: { path: number[]; f: number }[]; varint: { path: number[]; v: number }[] };

/** Recursively walk a protobuf message, recording fixed32 and varint fields with their paths. */
export function scanProto(buf: Uint8Array, path: number[], acc: ProtoScan, depth: number): void {
  let i = 0;
  while (i < buf.length) {
    let tag: number;
    [tag, i] = readVarint(buf, i);
    const field = Math.floor(tag / 8);
    const wire = tag & 7;
    if (field === 0) throw new Error("bad field");
    if (wire === 0) {
      let v: number;
      [v, i] = readVarint(buf, i);
      acc.varint.push({ path: [...path, field], v });
    } else if (wire === 5) {
      if (i + 4 > buf.length) throw new Error("short fixed32");
      const dv = new DataView(buf.buffer, buf.byteOffset + i, 4);
      acc.fixed32.push({ path: [...path, field], f: dv.getFloat32(0, true) });
      i += 4;
    } else if (wire === 1) {
      i += 8; // fixed64 — not needed
    } else if (wire === 2) {
      let len: number;
      [len, i] = readVarint(buf, i);
      if (i + len > buf.length) throw new Error("short bytes");
      const sub = buf.subarray(i, i + len);
      i += len;
      if (depth < 6 && len > 0) {
        try {
          scanProto(sub, [...path, field], acc, depth + 1);
        } catch {
          /* a real string/bytes leaf that isn't a sub-message — ignore */
        }
      }
    } else {
      throw new Error(`bad wire ${wire}`);
    }
  }
}

/** Take the first gRPC-Web data frame (flag bit 0x80 clear), skipping trailers. */
export function grpcDataFrame(buf: Uint8Array): Uint8Array | null {
  let i = 0;
  while (i + 5 <= buf.length) {
    const flags = buf[i];
    const len = (buf[i + 1] << 24) | (buf[i + 2] << 16) | (buf[i + 3] << 8) | buf[i + 4];
    const start = i + 5;
    const end = start + len;
    if ((flags & 0x80) === 0) return buf.subarray(start, end);
    i = end;
  }
  return null;
}

const samePath = (a: number[], b: number[]) => a.length === b.length && a.every((x, k) => x === b[k]);

/** Weekly pool percent + reset from a decoded GetGrokCreditsConfig message. */
export function parseGrokCreditsConfig(message: Uint8Array): { usedPct: number; resetAt?: number } | null {
  const acc: ProtoScan = { fixed32: [], varint: [] };
  try {
    scanProto(message, [], acc, 0);
  } catch {
    return null;
  }
  const preferred = acc.varint.find((v) => samePath(v.path, [1, 5, 1]));
  const stamps = acc.varint.filter((v) => v.v >= 1_600_000_000 && v.v <= 2_200_000_000);
  const resetSec = preferred?.v ?? (stamps.length ? Math.max(...stamps.map((v) => v.v)) : undefined);
  if (resetSec === undefined) return null; // no period → not the config message
  const pct =
    acc.fixed32.find((f) => samePath(f.path, [1, 1]) && f.f >= 0 && f.f <= 100) ??
    acc.fixed32.find((f) => f.path[f.path.length - 1] === 1 && f.f >= 0 && f.f <= 100);
  return { usedPct: pct ? pct.f : 0, resetAt: resetSec * 1000 };
}

/** gRPC status numbers that mean the same as an HTTP status. */
const GRPC_HTTP: Record<string, number> = { "7": 403, "8": 429, "13": 500, "14": 503, "16": 401 };

/** The pool reading, or why there is none. `failure` is null when the call worked but the account has no pool. */
async function grokConsumerUsage(
  token: string,
  timeoutMs = 8000,
): Promise<{ usedPct: number; resetAt?: number } | { failure: CollectorError | null }> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(CONSUMER_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/grpc-web+proto",
        "X-Grpc-Web": "1",
        Accept: "application/grpc-web+proto",
        "User-Agent": "grok-cli",
      },
      body: new Uint8Array([0, 0, 0, 0, 0]), // empty request message
      cache: "no-store",
      signal: ctrl.signal,
    });
    const gstatus = res.headers.get("grpc-status");
    const status = res.ok ? (gstatus && gstatus !== "0" ? (GRPC_HTTP[gstatus] ?? 400) : 200) : res.status;
    if (status !== 200) {
      return {
        failure: new CollectorError(`grok.com answered ${res.status}${gstatus ? `, gRPC status ${gstatus}` : ""}`, status, {
          code: classifyHttp(status),
          retryAfterMs: parseRetryAfter(res.headers.get("retry-after"), Date.now()),
        }),
      };
    }
    const frame = grpcDataFrame(new Uint8Array(await res.arrayBuffer()));
    return (frame && parseGrokCreditsConfig(frame)) || { failure: null };
  } catch (err) {
    return { failure: toCollectorError(err, timeoutMs) };
  } finally {
    clearTimeout(timer);
  }
}

export type GrokBilling = {
  /** Percent of the metered allowance used, or null when the account has no $ limit set. */
  usedPct: number | null;
  resetAt?: number;
  code: string;
  products: { name: string; pct: number }[];
};

/**
 * The billing payload comes in two shapes. Some accounts expose a direct
 * consumer percent (`creditUsagePercent` + a `productUsage` split); unified-
 * billing accounts instead report dollars under `config.used` against
 * `config.monthlyLimit`, from which we derive the percent. When no dollar limit
 * is set (a bundled X Premium entitlement), there is no percent to show and
 * `usedPct` is null — the consumer weekly-pool % lives on the Grok app's
 * ConsumerUiSvc surface, not here.
 */
export function parseGrokBilling(json: unknown): GrokBilling | null {
  const root = asRecord(json);
  if (!root) return null;
  const config = asRecord(root.config) ?? root;

  const directPct = num(root.creditUsagePercent ?? root.credit_usage_percent ?? config.creditUsagePercent);
  const usedVal = num(asRecord(config.used)?.val ?? config.used);
  const limitVal = num(asRecord(config.monthlyLimit)?.val ?? config.monthlyLimit);

  const period = asRecord(config.currentPeriod);
  const periodType = String(period?.type ?? root.periodType ?? root.period_type ?? "").toUpperCase();
  const code = periodType.includes("WEEK") ? "W" : "M";
  const resetAt = resetFrom(
    period?.end ?? config.billingPeriodEnd ?? root.periodEnd ?? root.period_end ?? root.resetAt,
  );

  const products: { name: string; pct: number }[] = [];
  const list = root.productUsage ?? root.product_usage;
  if (Array.isArray(list)) {
    for (const raw of list) {
      const rec = asRecord(raw);
      const pct = num(rec?.usagePercent ?? rec?.usage_percent ?? rec?.percent);
      const name = typeof rec?.product === "string" ? rec.product : null;
      if (name && pct !== null) products.push({ name, pct });
    }
    products.sort((a, b) => b.pct - a.pct);
  }

  let usedPct: number | null = null;
  if (directPct !== null) usedPct = Math.max(0, directPct);
  else if (limitVal !== null && limitVal > 0 && usedVal !== null) usedPct = Math.max(0, (usedVal / limitVal) * 100);
  else if (usedVal === null && directPct === null) return null; // unrecognizable payload

  return { usedPct, resetAt, code, products };
}

export async function collectGrokSub(): Promise<AdapterResult> {
  if ((await cred("GROK_USAGE")) !== "1") {
    return {
      status: {
        state: "skipped",
        code: "not-configured",
        detail: "Opt in with GROK_USAGE=1 to read the local Grok CLI login (undocumented usage endpoint).",
      },
    };
  }

  const auth = await readGrokToken();
  if (!auth) {
    return {
      status: {
        state: "skipped",
        code: "login-expired",
        title: "SuperGrok is not signed in on this server",
        detail: "No Grok CLI login on this machine. Run `grok login` once.",
      },
    };
  }
  if ("error" in auth) {
    return { status: { state: "error", code: "format-changed", detail: auth.error } };
  }
  if (auth.expiresAt !== null && auth.expiresAt < Date.now()) {
    return { status: { state: "error", code: "login-expired", detail: "Grok login expired. Run `grok login` once to refresh it." } };
  }

  // Primary: the consumer weekly pool (SuperGrok / X Premium). 0% is a real
  // reading, not a miss — a fresh week reads 0 until you spend against it.
  const pool = await grokConsumerUsage(auth.token);
  if (!("failure" in pool)) {
    return {
      feedId: "grok-sub",
      windows: { week: { used: pool.usedPct, resetAt: pool.resetAt, code: "W" } },
      status: { state: "ok", detail: `week ${Math.round(pool.usedPct)}% used` },
    };
  }

  // Fallback: the metered cli-chat-proxy billing surface (accounts with a $ cap).
  let json: unknown;
  try {
    ({ json } = await fetchJson(BILLING_URL, {
      headers: { Authorization: `Bearer ${auth.token}`, "User-Agent": "grok-cli" },
    }));
  } catch (err) {
    if (err instanceof CollectorError && (err.status === 401 || err.status === 403)) {
      throw new CollectorError(`Grok login rejected (${err.status}). Run \`grok login\` once to refresh it.`, err.status, {
        code: "login-expired",
        title: "Grok did not accept this server's login",
      });
    }
    throw err;
  }

  const billing = parseGrokBilling(json);
  if (!billing) {
    return { status: { state: "error", code: "format-changed", detail: "Grok billing payload was not in a recognized shape." } };
  }
  if (billing.usedPct === null) {
    // This surface has no percent to give, so what stopped the weekly pool is the real answer.
    if (pool.failure) throw pool.failure;
    return {
      status: {
        state: "skipped",
        code: "no-plan",
        detail: "No metered SuperGrok limit on the CLI billing surface — the weekly-pool % shows only in the Grok app.",
      },
    };
  }

  const windows: CollectorWindows = {
    week: { used: billing.usedPct, resetAt: billing.resetAt, code: billing.code },
  };
  const top = billing.products
    .slice(0, 2)
    .map((p) => `${p.name.toLowerCase()} ${Math.round(p.pct)}`)
    .join(" ");
  const period = billing.code === "W" ? "week" : "month";
  return {
    feedId: "grok-sub",
    windows,
    status: {
      state: "ok",
      detail: `${period} ${Math.round(billing.usedPct)}% used${top ? ` · ${top}` : ""}`,
    },
  };
}
