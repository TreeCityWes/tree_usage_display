import { NextResponse } from "next/server";
import { adminGuard } from "@/lib/admin-auth";
import { alertsPayload } from "@/lib/alerts";

export const dynamic = "force-dynamic";

/** The last 50 alerts with their delivery results, and where alerts go. The shape is AlertsPayload. */
export async function GET(request: Request) {
  const denied = await adminGuard(request);
  if (denied) return denied;
  return NextResponse.json(await alertsPayload(), { headers: { "Cache-Control": "no-store" } });
}
