import { readFile } from "node:fs/promises";
import { cliLoginFile } from "@/lib/collectors/cli-login";
import { CollectorError, cred, fetchJson, asRecord, num } from "@/lib/collectors/http";
import type { AdapterResult, CollectorWindows } from "@/lib/collectors/types";

/**
 * Codex (ChatGPT plan) quota via the local Codex CLI login — the same
 * opt-in, local-OAuth pattern as the Claude collector. The endpoint is the
 * one the CLI's own `/status` reads; it is undocumented.
 *
 * Unlike the Claude collector this one NEVER refreshes the token. OpenAI
 * rotates refresh tokens on every use and revokes the whole family when a
 * rotated token is replayed, so a second process refreshing would log the
 * user's `codex` out. An expired token is reported as stale instead.
 */

const USAGE_URL = "https://chatgpt.com/backend-api/wham/usage";
const FIVE_HOURS_S = 5 * 60 * 60;
const ONE_DAY_S = 24 * 60 * 60;
const ONE_WEEK_S = 7 * ONE_DAY_S;

type CodexAuth = {
  accessToken: string;
  accountId: string | null;
  authMode: string | null;
  expiresAt: number | null;
};

/** Payload of a JWT without verifying it — only the exp/account claims are read. */
function decodeJwtPayload(token: string): Record<string, unknown> | null {
  const parts = token.split(".");
  if (parts.length < 2) return null;
  try {
    const json = Buffer.from(parts[1].replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
    return asRecord(JSON.parse(json));
  } catch {
    return null;
  }
}

async function readCodexAuth(): Promise<CodexAuth | null> {
  let raw: Record<string, unknown> | null;
  try {
    raw = asRecord(JSON.parse(await readFile(cliLoginFile("codex"), "utf8")));
  } catch {
    return null;
  }
  const tokens = asRecord(raw?.tokens);
  const accessToken = typeof tokens?.access_token === "string" ? tokens.access_token : "";
  if (!accessToken) return null;
  const claims = decodeJwtPayload(accessToken);
  const authClaim = asRecord(claims?.["https://api.openai.com/auth"]);
  const fromClaim = typeof authClaim?.chatgpt_account_id === "string" ? authClaim.chatgpt_account_id : null;
  const exp = num(claims?.exp);
  return {
    accessToken,
    accountId: typeof tokens?.account_id === "string" && tokens.account_id ? tokens.account_id : fromClaim,
    authMode: typeof raw?.auth_mode === "string" ? raw.auth_mode : null,
    expiresAt: exp ? exp * 1000 : null,
  };
}

function epochMs(value: unknown): number | undefined {
  const n = num(value);
  if (n === null || n <= 0) return undefined;
  return n < 1e12 ? n * 1000 : n;
}

/** Roughly-equal window lengths: the API reports exact seconds, but be tolerant. */
function near(seconds: number, target: number) {
  return Math.abs(seconds - target) <= target * 0.05;
}

/**
 * Only the account-level `rate_limit` is read. Windows are identified by
 * `limit_window_seconds`, not by primary/secondary position — a Pro plan
 * reports just a weekly primary window, other plans lead with the 5-hour one.
 * Per-model limits under `additional_rate_limits` are deliberately ignored.
 */
export function parseCodexUsage(json: unknown, now = Date.now()): CollectorWindows {
  const root = asRecord(json);
  const rateLimit = asRecord(root?.rate_limit);
  const windows: CollectorWindows = {};
  for (const slot of ["primary_window", "secondary_window"]) {
    const win = asRecord(rateLimit?.[slot]);
    if (!win) continue;
    const used = num(win.used_percent);
    const seconds = num(win.limit_window_seconds);
    if (used === null || seconds === null) continue;
    const after = num(win.reset_after_seconds);
    const resetAt = epochMs(win.reset_at) ?? (after !== null && after > 0 ? now + after * 1000 : undefined);
    const patch = { used: Math.max(0, Math.min(100, used)), resetAt };
    if (near(seconds, FIVE_HOURS_S)) windows.hour ??= { ...patch, code: "5H" };
    else if (near(seconds, ONE_DAY_S)) windows.day ??= patch;
    else if (near(seconds, ONE_WEEK_S)) windows.week ??= patch;
  }
  return windows;
}

export async function collectCodex(): Promise<AdapterResult> {
  if ((await cred("CODEX_USAGE")) !== "1") {
    return {
      status: {
        state: "skipped",
        code: "not-configured",
        detail: "Opt in with CODEX_USAGE=1 to read the local Codex CLI login (undocumented usage endpoint).",
      },
    };
  }

  const auth = await readCodexAuth();
  if (!auth) {
    return {
      status: {
        state: "skipped",
        code: "login-expired",
        title: "Codex is not signed in on this server",
        detail: "No Codex CLI login on this machine. Run `codex` once.",
      },
    };
  }
  if (auth.authMode && auth.authMode !== "chatgpt") {
    return {
      status: {
        state: "skipped",
        code: "no-plan",
        title: "Codex is signed in with an API key, which has no plan meter",
        detail: "Codex is signed in with an API key, not a ChatGPT plan — no plan meter.",
        fix: [{ text: "On the computer that runs this server, sign in with your ChatGPT account:", command: "codex login" }],
      },
    };
  }
  if (auth.expiresAt !== null && auth.expiresAt < Date.now()) {
    return { status: { state: "error", code: "login-expired", detail: "Codex login expired. Run `codex` once to refresh it." } };
  }

  let json: unknown;
  try {
    ({ json } = await fetchJson(USAGE_URL, {
      headers: {
        Authorization: `Bearer ${auth.accessToken}`,
        ...(auth.accountId ? { "ChatGPT-Account-Id": auth.accountId } : {}),
        "User-Agent": "codex-cli",
      },
    }));
  } catch (err) {
    if (err instanceof CollectorError && (err.status === 401 || err.status === 403)) {
      throw new CollectorError(`Codex login rejected (${err.status}). Run \`codex\` once to refresh it.`, err.status, {
        code: "login-expired",
        title: "Codex did not accept this server's login",
      });
    }
    throw err;
  }

  const windows = parseCodexUsage(json);
  if (!windows.hour && !windows.week && !windows.day) {
    return { status: { state: "error", code: "format-changed", detail: "Codex usage payload had no 5-hour or weekly meters." } };
  }
  const plan = typeof asRecord(json)?.plan_type === "string" ? `${asRecord(json)?.plan_type} · ` : "";
  return {
    feedId: "codex",
    windows,
    status: {
      state: "ok",
      detail: `${plan}5h ${windows.hour ? Math.round(windows.hour.used) : "—"}% · week ${windows.week ? Math.round(windows.week.used) : "—"}%`,
    },
  };
}
