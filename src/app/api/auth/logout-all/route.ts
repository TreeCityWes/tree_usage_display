import { NextResponse } from "next/server";
import { adminGuard, clearedCookieHeader, destroyAllSessions } from "@/lib/admin-auth";

export const dynamic = "force-dynamic";

/** Sign out everywhere: ends every browser's session, this one included. The password stays the same. */
export async function POST(request: Request) {
  const denied = await adminGuard(request);
  if (denied) return denied;
  destroyAllSessions();
  return NextResponse.json({ ok: true }, { headers: { "Set-Cookie": clearedCookieHeader(request) } });
}
