import { NextResponse } from "next/server";
import { readSessionGuard } from "@/lib/admin-auth";
import { needsAttention, overallHealth } from "@/lib/collectors/health";
import { getCollectorStatus, maybeCollect } from "@/lib/collectors/run";
import { readStore } from "@/lib/store";

export const dynamic = "force-dynamic";

/**
 * For uptime monitors. Always 200 while the server runs; with `?strict=1` it is
 * 503 when any provider needs attention, for monitors that only look at the status.
 * Asking also keeps collection going when no screen is polling.
 */
export async function GET(request: Request) {
  const denied = readSessionGuard(request);
  if (denied) return denied;
  void maybeCollect({ wait: false }).catch(() => {});
  const [store, status] = [await readStore(), getCollectorStatus()];
  const now = Date.now();
  const state = overallHealth(status, now, store.demo === true);
  const failing = state === "degraded" || state === "down";
  const strict = new URL(request.url).searchParams.get("strict") === "1";
  return NextResponse.json(
    {
      state,
      ok: !failing,
      now,
      checkedAt: status.lastAt,
      problems: state === "paused" ? 0 : status.providers.filter((p) => needsAttention(p, now)).length,
      // Nothing is being checked in demo mode, so there is nothing to list.
      providers: state === "paused" ? [] : status.providers.filter((p) => p.code !== "off" && p.code !== "not-configured"),
    },
    { status: strict && failing ? 503 : 200, headers: { "Cache-Control": "no-store" } },
  );
}
