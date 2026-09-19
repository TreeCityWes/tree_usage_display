import { homedir } from "node:os";
import path from "node:path";
import { readFile } from "node:fs/promises";
import { CollectorError, asRecord, cred, env, fetchJson, num } from "@/lib/collectors/http";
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

function authPath() {
  const home = env("GROK_HOME");
  return path.join(home || path.join(homedir(), ".grok"), "auth.json");
}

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
    raw = JSON.parse(await readFile(authPath(), "utf8"));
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
        detail: "Opt in with GROK_USAGE=1 to read the local Grok CLI login (undocumented usage endpoint).",
      },
    };
  }

  const auth = await readGrokToken();
  if (!auth) {
    return { status: { state: "skipped", detail: "No Grok CLI login on this machine. Run `grok login` once." } };
  }
  if ("error" in auth) {
    return { status: { state: "error", detail: auth.error } };
  }
  if (auth.expiresAt !== null && auth.expiresAt < Date.now()) {
    return { status: { state: "error", detail: "Grok login expired. Run `grok login` once to refresh it." } };
  }

  let json: unknown;
  try {
    ({ json } = await fetchJson(BILLING_URL, {
      headers: { Authorization: `Bearer ${auth.token}`, "User-Agent": "grok-cli" },
    }));
  } catch (err) {
    if (err instanceof CollectorError && (err.status === 401 || err.status === 403)) {
      throw new CollectorError(`Grok login rejected (${err.status}). Run \`grok login\` once to refresh it.`, err.status);
    }
    throw err;
  }

  const billing = parseGrokBilling(json);
  if (!billing) {
    return { status: { state: "error", detail: "Grok billing payload was not in a recognized shape." } };
  }
  if (billing.usedPct === null) {
    return {
      status: {
        state: "skipped",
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
