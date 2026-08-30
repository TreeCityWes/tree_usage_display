import { cred, fetchJson, asArray, asRecord, num } from "@/lib/collectors/http";
import type { AdapterResult } from "@/lib/collectors/types";
import type { CollectorWindows } from "@/lib/collectors/types";

const TOKEN_TYPES = new Set(["TOKENS_LIMIT", "CREDIT_LIMIT"]);

function unwrapLimits(json: unknown) {
  const root = asRecord(json);
  const data = asRecord(root?.data) ?? root;
  return asArray(data?.limits);
}

export async function collectZai(): Promise<AdapterResult> {
  const key = (await cred("ZAI_API_KEY")) || (await cred("GLM_API_KEY"));
  if (!key) {
    return { status: { state: "skipped", detail: "Set ZAI_API_KEY." } };
  }

  const { json } = await fetchJson("https://api.z.ai/api/monitor/usage/quota/limit", {
    headers: { Authorization: `Bearer ${key}` },
  });
  const envelope = asRecord(json);
  if (envelope && envelope.success === false) {
    return { status: { state: "error", detail: "Z.ai reported no active coding plan." } };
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
    return { status: { state: "error", detail: "Quota payload had no 5-hour or weekly token meters." } };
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
