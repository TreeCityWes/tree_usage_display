import { NextResponse } from "next/server";
import { readGuard } from "@/lib/auth";
import { configuredSources } from "@/lib/collectors/configured";
import { maybeCollect } from "@/lib/collectors/run";
import { toDevicePayload } from "@/lib/quotas";
import { readStore } from "@/lib/store";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const unauthorized = readGuard(request);
  if (unauthorized) return unauthorized;
  void maybeCollect({ wait: false });
  const [store, configured] = await Promise.all([readStore(), configuredSources()]);
  return NextResponse.json(toDevicePayload(store, Date.now(), configured), {
    headers: { "Cache-Control": "no-store" },
  });
}
