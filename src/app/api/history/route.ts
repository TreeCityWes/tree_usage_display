import { NextResponse } from "next/server";
import { adminGuard, readSessionGuard } from "@/lib/admin-auth";
import { HISTORY_RETENTION_DAYS, HISTORY_SERIES_POINTS, readHistory } from "@/lib/history";
import { readStore } from "@/lib/store";

export const dynamic = "force-dynamic";

/**
 * Closed even without a DEVICE_TOKEN, unlike the live numbers: three months of readings show when
 * someone works, sleeps and is away. Only signed-in pages use it.
 *
 * Recorded usage: `?days=1..90` (default 7), `?feed=<id>` for one feed, `?detail=full` for every point. The shape is HistoryPayload.
 */
export async function GET(request: Request) {
  const denied = process.env.DEVICE_TOKEN ? readSessionGuard(request) : await adminGuard(request);
  if (denied) return denied;

  const params = new URL(request.url).searchParams;
  const rawDays = params.get("days") ?? "7";
  const days = Number(rawDays);
  if (!/^\d{1,2}$/.test(rawDays) || days < 1 || days > HISTORY_RETENTION_DAYS) {
    return NextResponse.json(
      { error: `days must be a whole number from 1 to ${HISTORY_RETENTION_DAYS}.` },
      { status: 400 },
    );
  }

  const store = await readStore();
  const feed = params.get("feed") ?? undefined;
  if (feed !== undefined && !store.feeds.some((item) => item.id === feed)) {
    return NextResponse.json({ error: "Unknown feed." }, { status: 404 });
  }

  try {
    const max = params.get("detail") === "full" ? Infinity : HISTORY_SERIES_POINTS;
    return NextResponse.json(await readHistory(store, Date.now(), days, feed, max), {
      headers: { "Cache-Control": "no-store" },
    });
  } catch {
    return NextResponse.json(
      { error: "The usage history file could not be read. Check the permissions of the data folder." },
      { status: 500 },
    );
  }
}
