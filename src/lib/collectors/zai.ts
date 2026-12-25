import { CollectorError, cred, fetchJson, asArray, asRecord, num } from "@/lib/collectors/http";
import type { AdapterResult, CollectorWindows } from "@/lib/collectors/types";
import type { HealthCode } from "@/lib/types";

const TOKEN_TYPES = new Set(["TOKENS_LIMIT", "CREDIT_LIMIT"]);

function unwrapLimits(json: unknown) {
  const root = asRecord(json);
  const data = asRecord(root?.data) ?? root;
  return asArray(data?.limits);
}

/**
 * Z.ai answers 200 for its own refusals: `{code, msg, success: false}`. The numbers are from its published
 * error table. Any other refusal is what an account without a coding plan gets.
 */
export function zaiRefusal(code: number | null): HealthCode {
  if (code === 401 || (code !== null && code >= 1000 && code <= 1004)) return "key-rejected";
  if (code === 403 || code === 1220 || (code !== null && code >= 1110 && code <= 1112)) return "no-permission";
  if (code === 429 || (code !== null && code >= 1302 && code <= 1305)) return "rate-limited";
  if (code !== null && code >= 502 && code <= 504) return "provider-down";
  return "no-plan";
}

export async function collectZai(): Promise<AdapterResult> {
  const key = (await cred("ZAI_API_KEY")) || (await cred("GLM_API_KEY"));
  if (!key) {
    return { status: { state: "skipped", code: "not-configured", detail: "Set ZAI_API_KEY." } };
  }

  const { json } = await fetchJson("https://api.z.ai/api/monitor/usage/quota/limit", {
    headers: { Authorization: `Bearer ${key}` },
  });
  const envelope = asRecord(json);
  if (envelope && envelope.success === false) {
    const code = zaiRefusal(num(envelope.code));
    if (code === "no-plan") return { status: { state: "error", code, detail: "Z.ai reported no active coding plan." } };
    throw new CollectorError(`${envelope.code} ${typeof envelope.msg === "string" ? envelope.msg : "request refused"}`, undefined, { code });
  }

  const windows: CollectorWindows = {};
  for (const raw of unwrapLimits(json)) {
    const item = asRecord(raw);
    if (!item) continue;
    const type = String(item.type ?? "");
    if (!TOKEN_TYPES.has(type) && type !== "TIME_LIMIT") continue;
    const used = num(item.percentage);
    if (used === null) continue;
    const resetMs = num(item.nextResetTime);
    const patch = { used, resetAt: resetMs ?? undefined };
    const unit = num(item.unit);
    const number = num(item.number) ?? 1;
    if (TOKEN_TYPES.has(type) && unit === 3 && number === 5) windows.hour = { ...patch, code: "5H" };
    else if (TOKEN_TYPES.has(type) && unit === 6) windows.week = patch;
    else if (type === "TIME_LIMIT" && unit === 5) windows.day = patch;
  }

  if (!windows.hour && !windows.week) {
    return { status: { state: "error", code: "format-changed", detail: "Quota payload had no 5-hour or weekly token meters." } };
  }

  return {
    feedId: "zai",
    windows,
    status: {
      state: "ok",
      detail: `5h ${windows.hour ? Math.round(windows.hour.used) : "—"}% · week ${windows.week ? Math.round(windows.week.used) : "—"}%`,
    },
  };
}
