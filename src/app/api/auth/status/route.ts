import { NextResponse } from "next/server";
import { hasPassword, sessionValid } from "@/lib/admin-auth";

export const dynamic = "force-dynamic";

/** `setup` = an admin password exists; `authed` = this browser holds a live session. */
export async function GET(request: Request) {
  return NextResponse.json(
    { setup: await hasPassword(), authed: sessionValid(request) },
    { headers: { "Cache-Control": "no-store" } },
  );
}
