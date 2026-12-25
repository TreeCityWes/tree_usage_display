import { NextResponse } from "next/server";
import {
  AuthStoreError,
  PASSWORD_MIN,
  authStoreErrorResponse,
  beginLoginAttempt,
  claimPassword,
  clearLoginFailures,
  clientIp,
  createSession,
  hasPassword,
  lockedOutResponse,
  sessionCookieHeader,
  setupCodeMatches,
  validPasswordShape,
} from "@/lib/admin-auth";

export const dynamic = "force-dynamic";

/**
 * First-run claim of the admin password. The server listens on the whole LAN,
 * so the claim also needs the one-time setup code printed in the server log:
 * only the person who started the server can see it. Once a password exists
 * this route is closed for good. Changing it needs the current one
 * (/api/auth/password); a forgotten one means deleting data/auth.json.
 *
 * `{ code, checkOnly: true }` only says whether the code is right, so the page
 * can ask for it before the password. It tells a guesser nothing the full
 * request would not, and a wrong code counts against the same lockout.
 */
export async function POST(request: Request) {
  // Wrong codes share the login limiter, so the code cannot be brute-forced.
  const ip = clientIp(request);
  const blockedMs = beginLoginAttempt(ip);
  if (blockedMs > 0) return lockedOutResponse(blockedMs);

  try {
    if (await hasPassword()) {
      return NextResponse.json({ error: "Admin password is already set." }, { status: 403 });
    }

    const body = (await request.json().catch(() => null)) as
      | { password?: unknown; code?: unknown; checkOnly?: unknown }
      | null;
    if (!setupCodeMatches(body?.code)) {
      return NextResponse.json(
        {
          error:
            "Setup code missing or wrong. It is printed in the server's terminal " +
            "(Docker: docker compose logs).",
          setupCode: true,
        },
        { status: 401 },
      );
    }
    if (body?.checkOnly === true) {
      clearLoginFailures(ip);
      return NextResponse.json({ ok: true });
    }
    if (!validPasswordShape(body?.password)) {
      return NextResponse.json(
        { error: `Password must be at least ${PASSWORD_MIN} characters.` },
        { status: 400 },
      );
    }

    // Single-flight: the pre-check above is a fast path; the claim itself is
    // serialized so two concurrent first-run submissions cannot both win.
    if (!(await claimPassword(body.password))) {
      return NextResponse.json({ error: "Admin password is already set." }, { status: 403 });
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
