import { NextResponse } from "next/server";
import { readSessionGuard } from "@/lib/admin-auth";
import { configuredSources } from "@/lib/collectors/configured";
import { getCollectorStatus, maybeCollect } from "@/lib/collectors/run";
import { withSparks } from "@/lib/history";
import { toSnapshot } from "@/lib/quotas";
import { readStore } from "@/lib/store";

export const dynamic = "force-dynamic";

/**
 * The very first snapshot waits for the collectors so the dashboard doesn't
 * flash zeros — but only this long. A hung provider serves what the store has;
 * the collect finishes in the background and the next poll picks it up.
 */
const FIRST_COLLECT_WAIT_MS = 10_000;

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
  const unauthorized = readSessionGuard(request);
  if (unauthorized) return unauthorized;
  const first = getCollectorStatus().lastAt === null;
  if (first) await boundedFirstCollect();
  else void maybeCollect({ wait: false });
  const [store, configured] = await Promise.all([readStore(), configuredSources()]);
  const now = Date.now();
  const snapshot = toSnapshot(store, now, configured);
  const feeds = await withSparks(snapshot.feeds, now);
  return NextResponse.json(
    { ...snapshot, feeds, collectors: getCollectorStatus() },
    { headers: { "Cache-Control": "no-store" } },
  );
}
