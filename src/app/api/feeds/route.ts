import { NextResponse } from "next/server";
import { mutationGuard } from "@/lib/auth";
import { emptyWindows, slugify, uniqueId } from "@/lib/quotas";
import { writeStore } from "@/lib/store";
import type { FeedConfig, WindowKey } from "@/lib/types";

export const dynamic = "force-dynamic";

function parseLimits(raw: unknown): Record<WindowKey, number> | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const hour = Number(o.hour);
  const day = Number(o.day);
  const week = Number(o.week);
  if (![hour, day, week].every((n) => Number.isFinite(n) && n > 0)) return null;
  return { hour, day, week };
}

export async function POST(request: Request) {
  const denied = mutationGuard(request);
  if (denied) return denied;
  const body = (await request.json().catch(() => null)) as {
    label?: string;
    short?: string;
    unit?: string;
    color?: string;
    limits?: unknown;
    burnPerMinute?: number;
  } | null;

  const label = body?.label?.trim();
  const limits = parseLimits(body?.limits);
  if (!label || !limits) {
    return NextResponse.json(
      { error: "Need a label and positive hour/day/week limits." },
      { status: 400 },
    );
  }

  const store = await writeStore((current) => {
    const id = uniqueId(slugify(label), current.feeds.map((f) => f.id));
    const feed: FeedConfig = {
      id,
      label,
      short: (body?.short?.trim() || label).slice(0, 10).toUpperCase(),
      unit: (body?.unit?.trim() || "units").slice(0, 8),
      color: body?.color?.trim() || "#9dffb0",
      limits,
      burnPerMinute: Math.max(0, Number(body?.burnPerMinute ?? 0.4) || 0.4),
    };
    return {
      ...current,
      feeds: [...current.feeds, feed],
      state: { ...current.state, [id]: { windows: emptyWindows(Date.now()) } },
    };
  });

  return NextResponse.json({ ok: true, feeds: store.feeds });
}

export async function PATCH(request: Request) {
  const denied = mutationGuard(request);
  if (denied) return denied;
  const body = (await request.json().catch(() => null)) as {
    id?: string;
    label?: string;
    short?: string;
    unit?: string;
    color?: string;
    limits?: unknown;
    burnPerMinute?: number;
    reset?: boolean;
  } | null;

  const id = body?.id?.trim();
  if (!id) return NextResponse.json({ error: "Missing id." }, { status: 400 });

  let found = false;
  const store = await writeStore((current) => {
    const idx = current.feeds.findIndex((f) => f.id === id);
    if (idx < 0) return current;
    found = true;
    const prev = current.feeds[idx];
    const limits = parseLimits(body?.limits) ?? prev.limits;
    const feeds = [...current.feeds];
    feeds[idx] = {
      ...prev,
      label: body?.label?.trim() || prev.label,
      short: (body?.short?.trim() || prev.short).slice(0, 10).toUpperCase(),
      unit: (body?.unit?.trim() || prev.unit).slice(0, 8),
      color: body?.color?.trim() || prev.color,
      limits,
      burnPerMinute:
        body?.burnPerMinute === undefined
          ? prev.burnPerMinute
          : Math.max(0, Number(body.burnPerMinute) || 0),
    };

    const state = { ...current.state };
    if (body?.reset) {
      state[id] = { windows: emptyWindows(Date.now()) };
    }

    return { ...current, feeds, state };
  });

  if (!found) return NextResponse.json({ error: "Unknown feed." }, { status: 404 });
  return NextResponse.json({ ok: true, feeds: store.feeds });
}

export async function DELETE(request: Request) {
  const denied = mutationGuard(request);
  if (denied) return denied;
  const url = new URL(request.url);
  const id = url.searchParams.get("id")?.trim();
  if (!id) return NextResponse.json({ error: "Missing id." }, { status: 400 });

  let found = false;
  const store = await writeStore((current) => {
    found = current.feeds.some((f) => f.id === id);
    if (!found) return current;
    const state = { ...current.state };
    delete state[id];
    return {
      ...current,
      feeds: current.feeds.filter((f) => f.id !== id),
      focusedFeedId: current.focusedFeedId === id ? null : current.focusedFeedId,
      state,
    };
  });

  if (!found) return NextResponse.json({ error: "Unknown feed." }, { status: 404 });
  return NextResponse.json({ ok: true, feeds: store.feeds });
}
