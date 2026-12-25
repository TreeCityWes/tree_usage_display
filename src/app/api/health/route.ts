import { NextResponse } from "next/server";
import { diagnosticGuard, readSessionGuard } from "@/lib/admin-auth";
import { needsAttention, overallHealth } from "@/lib/collectors/health";
import { getCollectorStatus, maybeCollect } from "@/lib/collectors/run";
import { readStore, storageHealth } from "@/lib/store";

export const dynamic = "force-dynamic";

/**
 * For uptime monitors. Always 200 while the server runs; with `?strict=1` it is
 * 503 when any provider needs attention, for monitors that only look at the status.
 * Asking also keeps collection going when no screen is polling.
 */
export async function GET(request: Request) {
  const denied = readSessionGuard(request);
  if (denied) return denied;
  if (new URL(request.url).searchParams.get("passive") !== "1") {
    void maybeCollect({ wait: false }).catch(() => {});
  }
  const [store, status] = [await readStore(), getCollectorStatus()];
  const now = Date.now();
  const state = overallHealth(status, now, store.demo === true);
  const failing = state === "degraded" || state === "down";
  const params = new URL(request.url).searchParams;
  const strict = params.get("strict") === "1";
  const ageMs = status.lastAt === null ? null : Math.max(0, now - status.lastAt);
  const ready = !storageHealth().saveFailed && state === "ok" && ageMs !== null && ageMs < 2 * status.staleAfterMs;
  const unavailable = (strict && failing) || (params.get("ready") === "1" && !ready);
  return NextResponse.json(
    {
      state,
      ok: !failing,
      ready,
      ageMs,
      now,
      checkedAt: status.lastAt,
      problems: state === "paused" ? 0 : status.providers.filter((p) => needsAttention(p, now)).length,
      // Nothing is being checked in demo mode, so there is nothing to list.
      providers: diagnosticGuard(request) || state === "paused" ? [] : status.providers.filter((p) => p.code !== "off" && p.code !== "not-configured"),
    },
    { status: unavailable ? 503 : 200, headers: { "Cache-Control": "no-store" } },
  );
}
