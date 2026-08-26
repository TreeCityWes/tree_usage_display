import { NextResponse } from "next/server";
import { mutationGuard } from "@/lib/auth";
import { getCollectorStatus, maybeCollect } from "@/lib/collectors/run";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json(getCollectorStatus(), { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
  const denied = mutationGuard(request);
  if (denied) return denied;
  const collectors = await maybeCollect({ force: true, wait: true });
  return NextResponse.json(collectors, { headers: { "Cache-Control": "no-store" } });
}
