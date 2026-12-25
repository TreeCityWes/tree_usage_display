import { NextResponse } from "next/server";
import { adminGuard, readSessionGuard } from "@/lib/admin-auth";
import { getCollectorStatus, isCollectorSource, maybeCollect } from "@/lib/collectors/run";

export const dynamic = "force-dynamic";

/** Collector status names providers and error text — reads-tier, not public. */
export async function GET(request: Request) {
  const denied = readSessionGuard(request);
  if (denied) return denied;
  return NextResponse.json(getCollectorStatus(), { headers: { "Cache-Control": "no-store" } });
}

/**
 * Checks every provider now, whatever its backoff. With `?source=<id>` only that
 * one runs, and the answer also carries its health as `provider`.
 */
export async function POST(request: Request) {
  const denied = await adminGuard(request);
  if (denied) return denied;
  const source = new URL(request.url).searchParams.get("source");
  if (source !== null && !isCollectorSource(source)) {
    return NextResponse.json({ error: "Unknown provider." }, { status: 400 });
  }
  const collectors = await maybeCollect({ force: true, wait: true, ...(source ? { source } : {}) });
  const provider = source ? collectors.providers.find((p) => p.id === source) : undefined;
  return NextResponse.json(
    { ...collectors, ...(provider ? { provider } : {}) },
    { headers: { "Cache-Control": "no-store" } },
  );
}
