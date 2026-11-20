import { NextResponse } from "next/server";
import {
  AuthStoreError,
  PASSWORD_MAX,
  authStoreErrorResponse,
  beginLoginAttempt,
  clearLoginFailures,
  clientIp,
  createSession,
  hasPassword,
  sessionCookieHeader,
  verifyPassword,
} from "@/lib/admin-auth";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  // Charge the attempt before the first await: a check-then-record split let a
  // burst of parallel guesses all pass the lockout. Only a success refunds it.
  const ip = clientIp(request);
  const blockedMs = beginLoginAttempt(ip);
  if (blockedMs > 0) {
    const retryAfterSeconds = Math.ceil(blockedMs / 1000);
    return NextResponse.json(
      { error: `Too many attempts — try again in ${retryAfterSeconds}s.`, retryAfterSeconds },
      { status: 429, headers: { "Retry-After": String(retryAfterSeconds) } },
    );
  }

  try {
    if (!(await hasPassword())) {
      return NextResponse.json(
        { error: "No admin password set yet.", setupRequired: true },
        { status: 403 },
      );
    }

    const body = (await request.json().catch(() => null)) as { password?: unknown } | null;
    const password = typeof body?.password === "string" ? body.password : "";

    // Reject oversize before scrypt so a huge body cannot burn CPU as a DoS.
    if (password.length > PASSWORD_MAX) {
      return NextResponse.json(
        { error: `Password must be at most ${PASSWORD_MAX} characters.` },
        { status: 400 },
      );
    }

    if (!password || !(await verifyPassword(password))) {
      return NextResponse.json({ error: "Wrong password." }, { status: 401 });
    }
  } catch (error) {
    if (error instanceof AuthStoreError) return authStoreErrorResponse();
    throw error;
  }

  clearLoginFailures(ip);
  const id = createSession();
  return NextResponse.json(
    { ok: true },
    { headers: { "Set-Cookie": sessionCookieHeader(request, id) } },
  );
}
