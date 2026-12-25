import { NextResponse } from "next/server";
import {
  AuthStoreError,
  PASSWORD_MAX,
  PASSWORD_MIN,
  adminGuard,
  authStoreErrorResponse,
  beginLoginAttempt,
  changePassword,
  clearLoginFailures,
  clientIp,
  createSession,
  lockedOutResponse,
  sessionCookieHeader,
  sessionPersistence,
  unauthorized,
  validPasswordShape,
} from "@/lib/admin-auth";

export const dynamic = "force-dynamic";

/**
 * Change the admin password: `{ current, next }`. Needs a signed-in browser and
 * the current password, so neither a borrowed session nor QUOTA_TOKEN is enough.
 * Every session ends; this browser gets a new one in the same response.
 *
 * A wrong current password is 403, not 401: the session is fine, and 401 is
 * what tells the page that it is not.
 */
export async function POST(request: Request) {
  const denied = await adminGuard(request);
  if (denied) return denied;
  const persistent = sessionPersistence(request);
  if (persistent === null) return unauthorized();

  const body = (await request.json().catch(() => null)) as { current?: unknown; next?: unknown } | null;
  const current = body?.current;
  const next = body?.next;
  if (typeof current !== "string" || !current || current.length > PASSWORD_MAX) {
    return NextResponse.json({ error: "Enter your current password.", field: "current" }, { status: 400 });
  }
  if (!validPasswordShape(next)) {
    return NextResponse.json(
      { error: `The new password must be ${PASSWORD_MIN} to ${PASSWORD_MAX} characters.`, field: "next" },
      { status: 400 },
    );
  }
  if (next === current) {
    return NextResponse.json({ error: "Choose a password that is different from the current one.", field: "next" }, { status: 400 });
  }

  // Shares the sign-in lockout, charged before the slow check as in /login.
  const ip = clientIp(request);
  const blockedMs = beginLoginAttempt(ip);
  if (blockedMs > 0) return lockedOutResponse(blockedMs);

  try {
    if (!(await changePassword(current, next))) {
      return NextResponse.json({ error: "That is not the current password.", field: "current" }, { status: 403 });
    }
  } catch (error) {
    if (error instanceof AuthStoreError) return authStoreErrorResponse();
    throw error;
  }

  clearLoginFailures(ip);
  const id = createSession(persistent);
  return NextResponse.json(
    { ok: true },
    { headers: { "Set-Cookie": sessionCookieHeader(request, id, persistent) } },
  );
}
