import { NextResponse } from "next/server";
import { ingestUsage, emptyWindows } from "@/lib/quotas";
import { writeStore } from "@/lib/store";
import { mutationGuard } from "@/lib/auth";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const denied = mutationGuard(request);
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
  const store = await writeStore((current) => {
    const feed = current.feeds.find((f) => f.id === feedId);
    if (!feed) return current;
    found = true;
    const prev = current.state[feedId] ?? { windows: emptyWindows(Date.now()) };
    return {
      ...current,
      state: { ...current.state, [feedId]: ingestUsage(prev, amount) },
    };
  });

  if (!found) {
    return NextResponse.json({ error: "Unknown feed." }, { status: 404 });
  }

  return NextResponse.json({ ok: true, feedId, amount, lastTickAt: store.lastTickAt });
}
