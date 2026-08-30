import { NextResponse } from "next/server";
import { adminGuard, readSessionGuard } from "@/lib/admin-auth";
import { getCollectorStatus, maybeCollect } from "@/lib/collectors/run";

export const dynamic = "force-dynamic";

/** Collector status names providers and error text — reads-tier, not public. */
export async function GET(request: Request) {
  const denied = readSessionGuard(request);
  if (denied) return denied;
  return NextResponse.json(getCollectorStatus(), { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
  const denied = await adminGuard(request);
  if (denied) return denied;
  const collectors = await maybeCollect({ force: true, wait: true });
  return NextResponse.json(collectors, { headers: { "Cache-Control": "no-store" } });
}
