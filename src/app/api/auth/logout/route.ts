import { NextResponse } from "next/server";
import { clearedCookieHeader, destroySession } from "@/lib/admin-auth";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  destroySession(request);
  return NextResponse.json(
    { ok: true },
    { headers: { "Set-Cookie": clearedCookieHeader(request) } },
  );
}
