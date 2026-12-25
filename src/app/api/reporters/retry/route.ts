import { NextResponse } from "next/server";
import { adminGuard } from "@/lib/admin-auth";
import { agyLocalStatus, resumeAgy } from "@/lib/collectors/antigravity";
import { maybeCollect } from "@/lib/collectors/run";

export const dynamic = "force-dynamic";

/**
 * "Try again" for agy on this server: lifts the pause and collects once. If agy
 * still misbehaves that costs at most one turn, and it is paused again.
 */
export async function POST(request: Request) {
  const denied = await adminGuard(request);
  if (denied) return denied;
  resumeAgy();
  // One run feeds both.
  await Promise.all((["antigravity", "antigravity-3p"] as const).map((source) => maybeCollect({ force: true, wait: true, source })));
  return NextResponse.json({ local: await agyLocalStatus() }, { headers: { "Cache-Control": "no-store" } });
}
