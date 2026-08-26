import { NextResponse } from "next/server";

export const TOKEN_HEADER = "x-quota-token";

export function mutationGuard(request: Request): Response | null {
  const expected = process.env.QUOTA_TOKEN;
  if (!expected) return null;
  const provided =
    request.headers.get(TOKEN_HEADER) ??
    new URL(request.url).searchParams.get("token");
  if (provided === expected) return null;
  return NextResponse.json({ error: "Missing or invalid token." }, { status: 401 });
}
