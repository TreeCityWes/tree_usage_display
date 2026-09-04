import { homedir } from "node:os";
import path from "node:path";
import { readFile, rename, writeFile } from "node:fs/promises";
import { CollectorError, cred, env, fetchJson, asRecord, num, sanitizeError } from "@/lib/collectors/http";
import type { AdapterResult } from "@/lib/collectors/types";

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

export async function collectClaude(): Promise<AdapterResult> {
  if ((await cred("CLAUDE_USAGE")) !== "1") {
    return {
      status: {
        state: "skipped",
        detail: "Opt in with CLAUDE_USAGE=1 to read the local Claude Code login (undocumented usage endpoint).",
      },
    };
  }

  const oauth = await loadFreshOauth();
  if (!oauth?.accessToken) {
    return { status: { state: "skipped", detail: "No Claude Code login on this machine. Run `claude` once." } };
  }

  const version = env("CLAUDE_CODE_VERSION") || "2.1.72";
  const { json } = await fetchJson("https://api.anthropic.com/api/oauth/usage", {
    headers: {
      Authorization: `Bearer ${oauth.accessToken}`,
      "anthropic-beta": "oauth-2025-04-20",
      "User-Agent": `claude-code/${version}`,
    },
  });

  // Only the plan-wide meters. The payload also carries per-model weekly
  // windows (seven_day_opus / seven_day_sonnet ...) and the extra-usage
  // overage block; those are deliberately not shown.
  const body = asRecord(json);
  const five = meter(body?.five_hour);
  const week = meter(body?.seven_day);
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
