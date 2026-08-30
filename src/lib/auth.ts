import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";

export const TOKEN_HEADER = "x-quota-token";

export function tokenMatches(request: Request, expected: string): boolean {
  // Header only — a ?token= query fallback used to exist, but URLs end up in
  // proxy logs, browser history, and Referer headers, which is no place for a
  // credential. The firmware and every documented client send the header.
  const provided = request.headers.get(TOKEN_HEADER);
  if (provided === null) return false;
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  // timingSafeEqual throws on length mismatch; compare lengths first without leaking contents.
  return a.length === b.length && timingSafeEqual(a, b);
}

function denied(): Response {
  return NextResponse.json({ error: "Missing or invalid token." }, { status: 401 });
}

/** Guards mutating routes with QUOTA_TOKEN (env-only). No-op when unset. */
export function mutationGuard(request: Request): Response | null {
  const expected = process.env.QUOTA_TOKEN;
  if (!expected) return null;
  return tokenMatches(request, expected) ? null : denied();
}

/**
 * Guards the read-only device/snapshot GETs with DEVICE_TOKEN (env-only, like
 * QUOTA_TOKEN — deliberately not settable from /config). Unset means open, the
 * right default on a trusted LAN; set it when the server is reachable beyond it.
 * QUOTA_TOKEN also passes, so a single-token setup keeps working.
 */
export function readGuard(request: Request): Response | null {
  const expected = process.env.DEVICE_TOKEN;
  if (!expected) return null;
  if (tokenMatches(request, expected)) return null;
  const admin = process.env.QUOTA_TOKEN;
  if (admin && tokenMatches(request, admin)) return null;
  return denied();
}
