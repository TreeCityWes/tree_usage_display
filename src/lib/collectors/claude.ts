import { homedir } from "node:os";
import path from "node:path";
import { readFile } from "node:fs/promises";
import { env, fetchJson, asRecord, num } from "@/lib/collectors/http";
import type { AdapterResult } from "@/lib/collectors/types";

type OauthBlock = {
  accessToken?: string;
  expiresAt?: number;
};

async function readClaudeOauth(): Promise<OauthBlock | null> {
  const file = path.join(homedir(), ".claude", ".credentials.json");
  try {
    const raw = JSON.parse(await readFile(file, "utf8")) as { claudeAiOauth?: OauthBlock };
    return raw.claudeAiOauth ?? null;
  } catch {
    return null;
  }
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
  if (env("CLAUDE_USAGE") !== "1") {
    return {
      status: {
        state: "skipped",
        detail: "Opt in with CLAUDE_USAGE=1 to read the local Claude Code login (undocumented usage endpoint).",
      },
    };
  }

  const oauth = await readClaudeOauth();
  if (!oauth?.accessToken) {
    return { status: { state: "skipped", detail: "No Claude Code login on this machine." } };
  }
  if (oauth.expiresAt && oauth.expiresAt < Date.now() + 60_000) {
    return { status: { state: "error", detail: "Claude Code session expired. Open Claude Code once to refresh." } };
  }

  const version = env("CLAUDE_CODE_VERSION") || "2.1.72";
  const { json } = await fetchJson("https://api.anthropic.com/api/oauth/usage", {
    headers: {
      Authorization: `Bearer ${oauth.accessToken}`,
      "anthropic-beta": "oauth-2025-04-20",
      "User-Agent": `claude-code/${version}`,
    },
  });

  const body = asRecord(json);
  const five = meter(body?.five_hour);
  const week = meter(body?.seven_day);
  const day = meter(body?.seven_day_opus) ?? meter(asRecord(body?.extra_usage));
  if (!five && !week) {
    return { status: { state: "error", detail: "Usage payload had no 5-hour or weekly meters." } };
  }

  return {
    feedId: "claude",
    windows: {
      ...(five ? { hour: five } : {}),
      ...(day ? { day } : {}),
      ...(week ? { week } : {}),
    },
    status: {
      state: "ok",
      detail: `5h ${five ? Math.round(five.used) : "—"}% · week ${week ? Math.round(week.used) : "—"}%`,
    },
  };
}
