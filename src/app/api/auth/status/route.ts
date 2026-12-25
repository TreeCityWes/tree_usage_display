import { NextResponse } from "next/server";
import {
  AuthStoreError,
  announceSetupCode,
  authStoreErrorResponse,
  hasPassword,
  renewedCookieHeader,
  sessionValid,
} from "@/lib/admin-auth";

export const dynamic = "force-dynamic";

/** `setup` = an admin password exists; `authed` = this browser holds a live session. */
export async function GET(request: Request) {
  let setup: boolean;
  try {
    setup = await hasPassword();
  } catch (error) {
    if (error instanceof AuthStoreError) return authStoreErrorResponse();
    throw error;
  }
  // Belt and braces for setups where instrumentation did not run: the first
  // visit to the claim screen makes sure the setup code is in the server log.
  if (!setup) await announceSetupCode();
  const headers = new Headers({ "Cache-Control": "no-store" });
  // The page asks this on every load, which keeps a "stay signed in" cookie from
  // running out while the session behind it is still being used.
  const renewed = renewedCookieHeader(request);
  if (renewed) headers.set("Set-Cookie", renewed);
  return NextResponse.json({ setup, authed: sessionValid(request) }, { headers });
}
