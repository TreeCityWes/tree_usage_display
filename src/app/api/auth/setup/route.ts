import { NextResponse } from "next/server";
import {
  PASSWORD_MIN,
  claimPassword,
  createSession,
  hasPassword,
  sessionCookieHeader,
  validPasswordShape,
} from "@/lib/admin-auth";

export const dynamic = "force-dynamic";

/**
 * First-run claim of the admin password. Trust-on-first-use: whoever reaches
 * the box first sets it (exactly like a fresh router). Once a password exists
 * this route is closed for good — changing it means deleting data/auth.json.
 */
export async function POST(request: Request) {
  if (await hasPassword()) {
    return NextResponse.json({ error: "Admin password is already set." }, { status: 403 });
  }

  const body = (await request.json().catch(() => null)) as { password?: unknown } | null;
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
  const id = createSession();
  return NextResponse.json(
    { ok: true },
    { headers: { "Set-Cookie": sessionCookieHeader(request, id) } },
  );
}
