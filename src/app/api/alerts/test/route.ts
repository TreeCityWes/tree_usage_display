import { NextResponse } from "next/server";
import { adminGuard } from "@/lib/admin-auth";
import { TELEGRAM_KEY, WEBHOOK_KEYS } from "@/lib/alert-delivery";
import { sendTest } from "@/lib/alerts";
import { onlyKeys, SettingError } from "@/lib/setting-error";

export const dynamic = "force-dynamic";

/** Enough to fix a typo a few times; not enough to flood a channel or probe a network. */
const TESTS_MAX = 5;
const TESTS_WINDOW_MS = 60_000;
const DESTINATION_KEYS: readonly string[] = [...WEBHOOK_KEYS, TELEGRAM_KEY];

let recent: number[] = [];

/**
 * Sends a labelled test to every destination, or to `{ destination: "WEBHOOK_URL" }`.
 * Answers 200 with the real result of each delivery: `ok` is false when any failed.
 */
export async function POST(request: Request) {
  const denied = await adminGuard(request);
  if (denied) return denied;

  let destination: string | undefined;
  try {
    const body = onlyKeys(await request.json().catch(() => null), ["destination"], "The request");
    if (body.destination !== undefined) {
      if (typeof body.destination !== "string" || !DESTINATION_KEYS.includes(body.destination)) {
        throw new SettingError(`destination must be one of: ${DESTINATION_KEYS.join(", ")}.`);
      }
      destination = body.destination;
    }
  } catch (error) {
    if (error instanceof SettingError) return NextResponse.json({ error: error.message }, { status: 400 });
    throw error;
  }

  const now = Date.now();
  recent = recent.filter((at) => now - at < TESTS_WINDOW_MS && at <= now);
  if (recent.length >= TESTS_MAX) {
    const wait = Math.max(1, Math.ceil((recent[0] + TESTS_WINDOW_MS - now) / 1000));
    return NextResponse.json(
      { error: `That is a lot of tests. Try again in ${wait} seconds.` },
      { status: 429, headers: { "Retry-After": String(wait) } },
    );
  }
  recent.push(now);

  const results = await sendTest(destination, now);
  if (results.length === 0) {
    return NextResponse.json({ error: "Nothing to test yet. Save a destination first." }, { status: 409 });
  }
  return NextResponse.json({ ok: results.every((result) => result.ok), results }, { headers: { "Cache-Control": "no-store" } });
}
