import { homedir } from "node:os";
import path from "node:path";
import { readFile, rename, writeFile } from "node:fs/promises";
import { CollectorError, cred, env, fetchJson, asArray, asRecord, num, sanitizeError } from "@/lib/collectors/http";
import type { AdapterResult, CollectorWindows } from "@/lib/collectors/types";

const CLAUDE_CLIENT_ID = "9d1c250a-e61b-44d9-88ed-5944d1962f5e";
const TOKEN_URL = "https://platform.claude.com/v1/oauth/token";
/** Same budget the other collectors get from fetchJson. */
const REFRESH_TIMEOUT_MS = 8000;

type OauthBlock = {
  accessToken?: string;
  refreshToken?: string;
  expiresAt?: number;
  [key: string]: unknown;
};

function credentialsPath() {
  return path.join(homedir(), ".claude", ".credentials.json");
}

async function readClaudeFile(): Promise<Record<string, unknown> | null> {
  try {
    const raw = JSON.parse(await readFile(credentialsPath(), "utf8"));
    return raw && typeof raw === "object" ? (raw as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

async function writeClaudeOauth(oauth: OauthBlock) {
  const file = credentialsPath();
  const raw = (await readClaudeFile()) ?? {};
  raw.claudeAiOauth = { ...(asRecord(raw.claudeAiOauth) ?? {}), ...oauth };
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, `${JSON.stringify(raw, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
  await rename(tmp, file);
}

async function refreshClaudeOauth(oauth: OauthBlock): Promise<OauthBlock> {
  if (!oauth.refreshToken) {
    throw new CollectorError("Claude Code session expired. Run `claude` once to refresh.");
  }
  let res: Response;
  try {
    res = await fetch(TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        grant_type: "refresh_token",
        refresh_token: oauth.refreshToken,
        client_id: CLAUDE_CLIENT_ID,
      }),
      signal: AbortSignal.timeout(REFRESH_TIMEOUT_MS),
    });
  } catch (err) {
    if (err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError")) {
      throw new CollectorError(`Claude token refresh timed out after ${REFRESH_TIMEOUT_MS}ms.`);
    }
    throw new CollectorError(err instanceof Error ? err.message : "Claude token refresh failed.");
  }
  const json = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!res.ok) {
    const detail = json ? JSON.stringify(json).slice(0, 180) : res.statusText;
    throw new CollectorError(`Claude refresh ${res.status} ${sanitizeError(detail)}. Run \`claude\` once to log in.`, res.status);
  }
  const access = typeof json?.access_token === "string" ? json.access_token : "";
  if (!access) throw new CollectorError("Claude refresh returned no access_token.");
  const next: OauthBlock = {
    ...oauth,
    accessToken: access,
    refreshToken: typeof json?.refresh_token === "string" ? json.refresh_token : oauth.refreshToken,
    expiresAt: Date.now() + (num(json?.expires_in) ?? 3600) * 1000,
  };
  await writeClaudeOauth(next);
  return next;
}

async function loadFreshOauth(): Promise<OauthBlock | null> {
  const file = await readClaudeFile();
  let oauth = asRecord(file?.claudeAiOauth) as OauthBlock | null;
  if (!oauth?.accessToken && !oauth?.refreshToken) return null;
  if (!oauth.expiresAt || oauth.expiresAt < Date.now() + 60_000) {
    oauth = await refreshClaudeOauth(oauth);
  }
  return oauth;
}

function meter(raw: unknown) {
  const rec = asRecord(raw);
  if (!rec) return null;
  const used = num(rec.utilization);
  if (used === null) return null;
  const reset = rec.resets_at;
  const resetAt = typeof reset === "string" ? Date.parse(reset) : num(reset);
  return {
    used,
    resetAt: resetAt && Number.isFinite(resetAt) ? resetAt : undefined,
  };
}

/** The plan-wide meters and the Fable model-scoped meters come from one payload. */
type UsageGate =
  | { state: "skip"; detail: string }
  | { state: "ok"; body: Record<string, unknown> | null };

async function fetchUsageGate(): Promise<UsageGate> {
  if ((await cred("CLAUDE_USAGE")) !== "1") {
    return {
      state: "skip",
      detail: "Opt in with CLAUDE_USAGE=1 to read the local Claude Code login (undocumented usage endpoint).",
    };
  }

  const oauth = await loadFreshOauth();
  if (!oauth?.accessToken) {
    return { state: "skip", detail: "No Claude Code login on this machine. Run `claude` once." };
  }

  const version = env("CLAUDE_CODE_VERSION") || "2.1.72";
  const { json } = await fetchJson("https://api.anthropic.com/api/oauth/usage", {
    headers: {
      Authorization: `Bearer ${oauth.accessToken}`,
      "anthropic-beta": "oauth-2025-04-20",
      "User-Agent": `claude-code/${version}`,
    },
  });
  return { state: "ok", body: asRecord(json) };
}

/**
 * Both Claude feeds run in the same collect pass; this shares one GET (and one
 * token refresh) between them. A successful payload is reused for a few
 * seconds; skips and errors are dropped immediately so a toggle or a retry
 * takes effect on the very next call.
 */
const USAGE_MEMO_MS = 15_000;
let usageMemo: { at: number; promise: Promise<UsageGate> } | null = null;

function loadUsagePayload(): Promise<UsageGate> {
  if (usageMemo && Date.now() - usageMemo.at < USAGE_MEMO_MS) return usageMemo.promise;
  const promise = fetchUsageGate();
  usageMemo = { at: Date.now(), promise };
  const forget = () => {
    if (usageMemo?.promise === promise) usageMemo = null;
  };
  promise.then((gate) => {
    if (gate.state === "skip") forget();
  }, forget);
  return promise;
}

/**
 * Fable's meters ride the payload's `limits` array as model-scoped entries:
 * `weekly_scoped` → the week window, `session_scoped` (when the plan exposes
 * one) → the 5-hour window. Other models' scoped limits are ignored.
 */
export function parseFableLimits(json: unknown): CollectorWindows {
  const out: CollectorWindows = {};
  for (const raw of asArray(asRecord(json)?.limits)) {
    const limit = asRecord(raw);
    if (!limit) continue;
    const model = asRecord(asRecord(limit.scope)?.model);
    const name = typeof model?.display_name === "string" ? model.display_name.trim().toLowerCase() : "";
    if (name !== "fable") continue;
    const used = num(limit.percent);
    if (used === null) continue;
    const reset = limit.resets_at;
    const resetAt = typeof reset === "string" ? Date.parse(reset) : num(reset);
    const window = { used, resetAt: resetAt && Number.isFinite(resetAt) ? resetAt : undefined };
    if (limit.kind === "weekly_scoped") out.week = window;
    else if (limit.kind === "session_scoped") out.hour = { ...window, code: "5H" };
  }
  return out;
}

export async function collectClaude(): Promise<AdapterResult> {
  const gate = await loadUsagePayload();
  if (gate.state === "skip") return { status: { state: "skipped", detail: gate.detail } };

  // Only the plan-wide meters. The payload also carries other per-model weekly
  // windows (seven_day_opus / seven_day_sonnet ...) and the extra-usage
  // overage block; those are deliberately not shown (Fable is the exception —
  // it has its own feed via parseFableLimits).
  const five = meter(gate.body?.five_hour);
  const week = meter(gate.body?.seven_day);
  if (!five && !week) {
    return { status: { state: "error", detail: "Usage payload had no 5-hour or weekly meters." } };
  }

  return {
    feedId: "claude",
    windows: {
      ...(five ? { hour: { ...five, code: "5H" } } : {}),
      ...(week ? { week } : {}),
    },
    status: {
      state: "ok",
      detail: `5h ${five ? Math.round(five.used) : "—"}% · week ${week ? Math.round(week.used) : "—"}%`,
    },
  };
}

export async function collectClaudeFable(): Promise<AdapterResult> {
  const gate = await loadUsagePayload();
  if (gate.state === "skip") return { status: { state: "skipped", detail: gate.detail } };

  const windows = parseFableLimits(gate.body);
  if (!windows.hour && !windows.week) {
    return { status: { state: "error", detail: "Usage payload had no Fable limits." } };
  }

  return {
    feedId: "claude-fable",
    windows,
    status: {
      state: "ok",
      detail: `week ${windows.week ? Math.round(windows.week.used) : "—"}%${
        windows.hour ? ` · 5h ${Math.round(windows.hour.used)}%` : ""
      }`,
    },
  };
}
