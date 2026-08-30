import { NextResponse } from "next/server";
import {
  clearLoginFailures,
  clientIp,
  createSession,
  hasPassword,
  loginBlockedMs,
  recordLoginFailure,
  sessionCookieHeader,
  verifyPassword,
} from "@/lib/admin-auth";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!(await hasPassword())) {
    return NextResponse.json(
      { error: "No admin password set yet.", setupRequired: true },
      { status: 403 },
    );
  }

  const ip = clientIp(request);
  const blockedMs = loginBlockedMs(ip);
  if (blockedMs > 0) {
    const retryAfterSeconds = Math.ceil(blockedMs / 1000);
    return NextResponse.json(
      { error: `Too many attempts — try again in ${retryAfterSeconds}s.`, retryAfterSeconds },
      { status: 429, headers: { "Retry-After": String(retryAfterSeconds) } },
    );
  }

  const body = (await request.json().catch(() => null)) as { password?: unknown } | null;
  const password = typeof body?.password === "string" ? body.password : "";

  if (!password || !(await verifyPassword(password))) {
    recordLoginFailure(ip);
    return NextResponse.json({ error: "Wrong password." }, { status: 401 });
  }

  clearLoginFailures(ip);
  const id = createSession();
  return NextResponse.json(
    { ok: true },
    { headers: { "Set-Cookie": sessionCookieHeader(request, id) } },
  );
}
