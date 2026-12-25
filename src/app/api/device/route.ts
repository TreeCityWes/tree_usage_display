import { NextResponse } from "next/server";
import { readGuard } from "@/lib/auth";
import { configuredSources } from "@/lib/collectors/configured";
import { maybeCollect } from "@/lib/collectors/run";
import { firmwareOffer, noteDeviceReport, readStaged } from "@/lib/firmware";
import { toDevicePayload, wantsClock, withoutClock } from "@/lib/quotas";
import { readStore } from "@/lib/store";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const unauthorized = readGuard(request);
  if (unauthorized) return unauthorized;
  // Newer firmware reports its build on every poll; the updater panel shows it.
  const runningDigest = noteDeviceReport(request);
  if (new URL(request.url).searchParams.get("passive") !== "1") {
    void maybeCollect({ wait: false }).catch(() => {});
  }
  const [store, configured, staged] = await Promise.all([
    readStore(),
    configuredSources(),
    readStaged(),
  ]);
  const fw = firmwareOffer(staged, runningDigest);
  // `e` changes every poll and `do` with every showreel restart; only screens that keep both out of their
  // frame signature (the phone, firmware ≥ 0.3.0) ask for them.
  const payload = toDevicePayload(store, Date.now(), configured);
  return NextResponse.json(
    { ...(wantsClock(request.headers) ? payload : withoutClock(payload)), ...(fw ? { fw } : {}) },
    { headers: { "Cache-Control": "no-store", Vary: "X-Screen-Clock" } },
  );
}
