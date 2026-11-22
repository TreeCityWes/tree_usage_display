import { homedir } from "node:os";
import path from "node:path";
import { readFile } from "node:fs/promises";
import { CollectorError, cred, env, fetchJson, asArray, asRecord, num } from "@/lib/collectors/http";
import type { AdapterResult, CollectorWindows } from "@/lib/collectors/types";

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

/**
 * Read-only, like the Codex and Grok collectors: the Claude CLI owns this login.
 * Refreshing it here would rotate the refresh token underneath a running CLI,
 * and a refresh/write race can sign one side out. An expired token is reported
 * so the user can run `claude` once, which renews it.
 */
async function loadOauth(): Promise<OauthBlock | null> {
  const file = await readClaudeFile();
  const oauth = asRecord(file?.claudeAiOauth) as OauthBlock | null;
  if (!oauth?.accessToken) return null;
  if (oauth.expiresAt && oauth.expiresAt < Date.now() + 60_000) {
    throw new CollectorError("Claude Code login expired. Run `claude` once to renew it.");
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

  const oauth = await loadOauth();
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
 * Both Claude feeds run in the same collect pass; this shares one GET between them. A successful payload is reused for a few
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

/**
 * The plan-wide windows from one usage payload. Between sessions the API sends
 * no 5-hour meter (null, or a null utilization) while the weekly one is there:
 * the 5H window is then kept as `idle` (used 0, no reset) so the screens can say
 * so instead of dropping it. Null when neither meter is present.
 */
export function parseClaudeWindows(json: unknown): CollectorWindows | null {
  const body = asRecord(json);
  // Only the plan-wide meters. The payload also carries other per-model weekly
  // windows (seven_day_opus / seven_day_sonnet ...) and the extra-usage
  // overage block; those are deliberately not shown (Fable is the exception —
  // it has its own feed via parseFableLimits).
  const five = meter(body?.five_hour);
  const week = meter(body?.seven_day);
  if (!five && !week) return null;
  return {
    ...(five ? { hour: { ...five, code: "5H" } } : { hour: { used: 0, code: "5H", idle: true as const } }),
    ...(week ? { week } : {}),
  };
}

export async function collectClaude(): Promise<AdapterResult> {
  const gate = await loadUsagePayload();
  if (gate.state === "skip") return { status: { state: "skipped", detail: gate.detail } };

  const windows = parseClaudeWindows(gate.body);
  if (!windows) {
    return { status: { state: "error", detail: "Usage payload had no 5-hour or weekly meters." } };
  }

  const { hour, week } = windows;
  const five = hour?.idle ? "idle" : hour ? `${Math.round(hour.used)}%` : "—";
  return {
    feedId: "claude",
    windows,
    status: {
      state: "ok",
      detail: `5h ${five} · week ${week ? Math.round(week.used) : "—"}%`,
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
