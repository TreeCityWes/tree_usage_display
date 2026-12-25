import { NextResponse } from "next/server";
import { diagnosticGuard } from "@/lib/admin-auth";
import { configuredSources } from "@/lib/collectors/configured";
import { getCollectorStatus, maybeCollect } from "@/lib/collectors/run";
import { withSparks } from "@/lib/history";
import { toSnapshot } from "@/lib/quotas";
import { readStore } from "@/lib/store";

export const dynamic = "force-dynamic";

/**
 * The very first snapshot waits for the collectors so the dashboard doesn't
 * flash zeros — but only this long. Readings land without waiting for the
 * slowest provider, and the next poll picks that one up.
 */
const FIRST_COLLECT_WAIT_MS = 4000;

function boundedFirstCollect(): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, FIRST_COLLECT_WAIT_MS);
    maybeCollect({ wait: true })
      .catch(() => undefined)
      .finally(() => {
        clearTimeout(timer);
        resolve();
      });
  });
}

export async function GET(request: Request) {
  const unauthorized = diagnosticGuard(request);
  if (unauthorized) return unauthorized;
  const first = getCollectorStatus().lastAt === null;
  if (new URL(request.url).searchParams.get("passive") !== "1") {
    if (first) await boundedFirstCollect();
    else void maybeCollect({ wait: false }).catch(() => {});
  }
  const [store, configured] = await Promise.all([readStore(), configuredSources()]);
  const now = Date.now();
  const snapshot = toSnapshot(store, now, configured);
  const feeds = await withSparks(snapshot.feeds, now);
  return NextResponse.json(
    { ...snapshot, feeds, collectors: getCollectorStatus() },
    { headers: { "Cache-Control": "no-store" } },
  );
}
