import { NextResponse } from "next/server";
import { notifyAlerts } from "@/lib/alerts";
import { recordHistory } from "@/lib/history";
import { ingestUsage, emptyWindows } from "@/lib/quotas";
import { writeStore } from "@/lib/store";
import { adminGuard } from "@/lib/admin-auth";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const denied = await adminGuard(request);
  if (denied) return denied;

  const body = (await request.json().catch(() => null)) as {
    feedId?: string;
    amount?: number;
  } | null;

  const feedId = body?.feedId?.trim();
  const amount = Number(body?.amount ?? 1);

  if (!feedId || !Number.isFinite(amount) || amount <= 0) {
    return NextResponse.json(
      { error: "Provide feedId and a positive amount." },
      { status: 400 },
    );
  }

  let found = false;
  let notManual = false;
  const store = await writeStore((current) => {
    const feed = current.feeds.find((f) => f.id === feedId);
    if (!feed) return current;
    // Collectors own their meters — /api/ingest is only for manual/custom feeds.
    if ((feed.source ?? "manual") !== "manual") {
      notManual = true;
      return current;
    }
    found = true;
    const prev = current.state[feedId] ?? { windows: emptyWindows(Date.now()) };
    return {
      ...current,
      state: { ...current.state, [feedId]: ingestUsage(prev, amount) },
    };
  });

  if (notManual) {
    return NextResponse.json(
      { error: "Only manual feeds accept ingest; collector feeds are updated by their adapters." },
      { status: 400 },
    );
  }

  if (!found) {
    return NextResponse.json({ error: "Unknown feed." }, { status: 404 });
  }

  await recordHistory(store, Date.now(), (feed) => feed.id === feedId);

  // Manual feeds only ever move here, so this is their one chance to alert —
  // waiting for the next collect cycle could mean never. Best-effort on purpose.
  try {
    await notifyAlerts();
  } catch {
    // A webhook problem must not fail the ingest.
  }

  return NextResponse.json({ ok: true, feedId, amount, lastTickAt: store.lastTickAt });
}
