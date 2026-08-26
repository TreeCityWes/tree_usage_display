import { NextResponse } from "next/server";
import { clamp } from "@/lib/quotas";
import { writeStore } from "@/lib/store";
import { mutationGuard } from "@/lib/auth";

export const dynamic = "force-dynamic";

export async function PATCH(request: Request) {
  const denied = mutationGuard(request);
  if (denied) return denied;

  const body = (await request.json().catch(() => null)) as {
    simulate?: boolean;
    pollIntervalMs?: number;
    autoFocus?: boolean;
    focusedFeedId?: string | null;
    cycle?: boolean;
  } | null;

  if (!body) {
    return NextResponse.json({ error: "Invalid JSON." }, { status: 400 });
  }

  const store = await writeStore((current) => {
    const next = { ...current };

    if (typeof body.simulate === "boolean") next.simulate = body.simulate;
    if (typeof body.pollIntervalMs === "number") {
      next.pollIntervalMs = Math.round(clamp(body.pollIntervalMs, 5000, 10000));
    }
    if (typeof body.autoFocus === "boolean") next.autoFocus = body.autoFocus;
    if (body.focusedFeedId === null || typeof body.focusedFeedId === "string") {
      next.focusedFeedId = body.focusedFeedId;
      if (body.focusedFeedId) next.autoFocus = false;
    }
    if (body.cycle && next.feeds.length > 0) {
      next.autoFocus = false;
      const ids = next.feeds.map((f) => f.id);
      const currentId = next.focusedFeedId && ids.includes(next.focusedFeedId)
        ? next.focusedFeedId
        : ids[0];
      const idx = ids.indexOf(currentId);
      next.focusedFeedId = ids[(idx + 1) % ids.length];
    }

    return next;
  });

  return NextResponse.json({
    simulate: store.simulate,
    pollIntervalMs: store.pollIntervalMs,
    autoFocus: store.autoFocus,
    focusedFeedId: store.focusedFeedId,
  });
}
