import { NextResponse } from "next/server";
import { readGuard } from "@/lib/auth";
import { configuredSources } from "@/lib/collectors/configured";
import { maybeCollect } from "@/lib/collectors/run";
import { firmwareOffer, noteDeviceReport, readStaged } from "@/lib/firmware";
import { toDevicePayload } from "@/lib/quotas";
import { readStore } from "@/lib/store";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const unauthorized = readGuard(request);
  if (unauthorized) return unauthorized;
  // Newer firmware reports its build on every poll; the updater panel shows it.
  const runningDigest = noteDeviceReport(request);
  void maybeCollect({ wait: false });
  const [store, configured, staged] = await Promise.all([
    readStore(),
    configuredSources(),
    readStaged(),
  ]);
  const fw = firmwareOffer(staged, runningDigest);
  return NextResponse.json(
    { ...toDevicePayload(store, Date.now(), configured), ...(fw ? { fw } : {}) },
    { headers: { "Cache-Control": "no-store" } },
  );
}
