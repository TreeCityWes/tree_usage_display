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

const BILLING_URL = "https://cli-chat-proxy.grok.com/v1/billing?format=credits";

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

export function pickGrokToken(raw: unknown): string | null {
  const root = asRecord(raw);
  if (!root) return null;
  for (const keys of TOKEN_PATHS) {
    let node: unknown = root;
    for (const k of keys) node = asRecord(node)?.[k];
    if (typeof node === "string" && node.trim()) return node.trim();
  }
  return null;
}

async function readGrokToken(): Promise<{ token: string } | { error: string } | null> {
  let raw: unknown;
  try {
    raw = JSON.parse(await readFile(authPath(), "utf8"));
  } catch {
    return null; // no login file
  }
  const token = pickGrokToken(raw);
  if (!token) {
    const fields = Object.keys(asRecord(raw) ?? {}).slice(0, 8).join(", ");
    return { error: `Grok login found but no token field recognized (saw: ${fields || "none"}).` };
  }
  return { token };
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
  used: number;
  resetAt?: number;
  code: string;
  products: { name: string; pct: number }[];
};

/** Percent-used + reset for the weekly shared pool, plus the per-product split. */
export function parseGrokBilling(json: unknown): GrokBilling | null {
  const root = asRecord(json);
  if (!root) return null;
  const used = num(root.creditUsagePercent ?? root.credit_usage_percent ?? root.usagePercent);
  if (used === null) return null;
  const resetAt = resetFrom(root.periodEnd ?? root.period_end ?? root.resetAt ?? root.reset_at);
  const periodType = String(root.periodType ?? root.period_type ?? "").toUpperCase();
  const code = periodType.includes("MONTH") ? "M" : "W";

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
  return { used: Math.max(0, used), resetAt, code, products };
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
    return { status: { state: "error", detail: "Grok billing payload had no usage percent." } };
  }

  const windows: CollectorWindows = {
    week: { used: billing.used, resetAt: billing.resetAt, code: billing.code },
  };
  const top = billing.products
    .slice(0, 2)
    .map((p) => `${p.name.toLowerCase()} ${Math.round(p.pct)}`)
    .join(" ");
  return {
    feedId: "grok-sub",
    windows,
    status: {
      state: "ok",
      detail: `week ${Math.round(billing.used)}% used${top ? ` · ${top}` : ""}`,
    },
  };
}
