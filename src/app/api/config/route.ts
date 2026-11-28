import { NextResponse } from "next/server";
import { adminGuard } from "@/lib/admin-auth";
import {
  emptyWindows,
  feedThresholds,
  isEnabledFeed,
  isValidHhMm,
  slugify,
  uniqueId,
} from "@/lib/quotas";
import { readStore, writeStore } from "@/lib/store";
import { DEFAULT_FEEDS } from "@/lib/seed";
import { SECRET_FIELDS, secretStatuses } from "@/lib/secrets";
import { configuredSources } from "@/lib/collectors/configured";
import { DEFAULT_FACE_KEY, FACE_KEYS, findFace, isValidFaceKey } from "@/lib/faces";
import { customFeedColor, isValidThemeKey, THEME_KEYS } from "@/lib/theme";
import type { FeedConfig, FeedGroup, QuietHours, Store, WindowKey } from "@/lib/types";
import { clamp } from "@/lib/utils";

export const dynamic = "force-dynamic";

const TITLE_MAX = 14;
/** Labels render in the web UI only, but an unbounded string still bloats the store. */
const LABEL_MAX = 48;
/** The device roster paints up to 18 characters of `short`. */
const SHORT_MAX = 18;
/** The device roster paints up to 8 characters of `unit`. */
const UNIT_MAX = 8;
/** The device pages through 4 feeds a screen; past 32 the roster is unusable anyway. */
const FEEDS_MAX = 32;

const HEX_RE = /^#[0-9a-fA-F]{6}$/;

function parseThemePatch(body: { theme?: unknown; customBg?: unknown; customGlow?: unknown }) {
  const theme = body.theme === undefined ? undefined : String(body.theme);
  if (theme !== undefined && !isValidThemeKey(theme)) return "invalid" as const;
  const pick = (raw: unknown) =>
    raw === undefined ? undefined : typeof raw === "string" && HEX_RE.test(raw.trim()) ? raw.trim().toLowerCase() : ("invalid" as const);
  const customBg = pick(body.customBg);
  const customGlow = pick(body.customGlow);
  if (customBg === "invalid" || customGlow === "invalid") return "invalid" as const;
  return { theme, customBg, customGlow };
}

type FeedPatch = {
  id?: unknown;
  label?: unknown;
  short?: unknown;
  ghost?: unknown;
  group?: unknown;
  enabled?: unknown;
  limits?: unknown;
  warnAt?: unknown;
  critAt?: unknown;
};

function parseGroup(raw: unknown): FeedGroup | null {
  return raw === "api" || raw === "sub" ? raw : null;
}

function publicFeed(feed: FeedConfig) {
  const { warnAt, critAt } = feedThresholds(feed);
  return {
    id: feed.id,
    label: feed.label,
    short: feed.short,
    unit: feed.unit,
    limits: feed.limits,
    ghost: feed.ghost ?? false,
    group: feed.group ?? "sub",
    enabled: isEnabledFeed(feed),
    source: feed.source ?? "manual",
    warnAt,
    critAt,
  };
}

/** Both thresholds are resolved against what is stored, so a patch may send just one. */
function parseThresholds(patch: FeedPatch, prev: FeedConfig): { warnAt: number; critAt: number } | "invalid" | null {
  if (patch.warnAt === undefined && patch.critAt === undefined) return null;
  const stored = feedThresholds(prev);
  // Whole percents only: the screens draw thresholds as ticks beside rounded readings.
  const warnAt = patch.warnAt === undefined ? stored.warnAt : Math.round(Number(patch.warnAt));
  const critAt = patch.critAt === undefined ? stored.critAt : Math.round(Number(patch.critAt));
  const sane = (n: number) => Number.isFinite(n) && n >= 1 && n <= 100;
  if (!sane(warnAt) || !sane(critAt) || warnAt >= critAt) return "invalid";
  return { warnAt, critAt };
}

function parseQuiet(raw: unknown): QuietHours | null | "invalid" {
  if (raw === null) return null;
  if (!raw || typeof raw !== "object") return "invalid";
  const { start, end } = raw as { start?: unknown; end?: unknown };
  if (!isValidHhMm(start) || !isValidHhMm(end)) return "invalid";
  return { start: start.trim(), end: end.trim() };
}

function parseLimits(raw: unknown): Record<WindowKey, number> | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const hour = Number(o.hour);
  const day = Number(o.day);
  const week = Number(o.week);
  if (![hour, day, week].every((n) => Number.isFinite(n) && n > 0)) return null;
  return { hour, day, week };
}

async function configPayload(store: Store) {
  return {
    title: store.title,
    demo: Boolean(store.demo),
    demoMode: store.demoMode ?? "showreel",
    quiet: store.quiet ?? null,
    orientation: store.orientation ?? "portrait",
    apiOnScreens: store.apiOnScreens !== false,
    pollIntervalMs: store.pollIntervalMs,
    theme: store.theme ?? "phosphor",
    customBg: store.customBg ?? null,
    customGlow: store.customGlow ?? null,
    themeKeys: THEME_KEYS,
    face: findFace(store.face).key,
    faceKeys: FACE_KEYS,
    feeds: store.feeds.map(publicFeed),
    secretFields: SECRET_FIELDS,
    secrets: await secretStatuses(),
    // The server's own credential check, so the UI's CONFIGURED badge matches
    // what the collectors and device roster actually do (Grok needs both fields).
    configuredSources: [...(await configuredSources())],
  };
}

export async function GET(request: Request) {
  const denied = await adminGuard(request);
  if (denied) return denied;
  const store = await readStore();
  return NextResponse.json(await configPayload(store), {
    headers: { "Cache-Control": "no-store" },
  });
}

export async function PATCH(request: Request) {
  const denied = await adminGuard(request);
  if (denied) return denied;

  const body = (await request.json().catch(() => null)) as {
    title?: unknown;
    feeds?: unknown;
    demo?: unknown;
    demoMode?: unknown;
    quiet?: unknown;
    orientation?: unknown;
    apiOnScreens?: unknown;
    pollIntervalMs?: unknown;
    theme?: unknown;
    customBg?: unknown;
    customGlow?: unknown;
    face?: unknown;
  } | null;

  if (!body) return NextResponse.json({ error: "Invalid JSON." }, { status: 400 });

  if (body.face !== undefined && (typeof body.face !== "string" || !isValidFaceKey(body.face))) {
    return NextResponse.json({ error: `face must be one of: ${FACE_KEYS.join(", ")}.` }, { status: 400 });
  }

  const themePatch = parseThemePatch(body);
  if (themePatch === "invalid") {
    return NextResponse.json(
      {
        error:
          "theme must be a preset key or \"custom\"; customBg/customGlow must be #rrggbb hex.",
      },
      { status: 400 },
    );
  }

  if (body.orientation !== undefined && body.orientation !== "portrait" && body.orientation !== "landscape") {
    return NextResponse.json(
      { error: 'Orientation must be "portrait" or "landscape".' },
      { status: 400 },
    );
  }

  const patches = Array.isArray(body.feeds) ? (body.feeds as FeedPatch[]) : [];

  let quiet: QuietHours | null | undefined;
  if (body.quiet !== undefined) {
    const parsed = parseQuiet(body.quiet);
    if (parsed === "invalid") {
      return NextResponse.json(
        { error: "Quiet hours need start and end as HH:MM 24-hour times, or null to disable." },
        { status: 400 },
      );
    }
    quiet = parsed;
  }

  // Thresholds are validated against the stored feed inside the store mutex —
  // a throw aborts before anything persists, so a bad number cannot land a
  // half-applied patch even under concurrent writes. Unknown ids fail the
  // same way: validate every patch id before mutating so a 404 never leaves
  // a partial write on disk.
  class InvalidThresholds extends Error {}
  class UnknownFeeds extends Error {
    constructor(readonly ids: string[]) {
      super(ids.join(", "));
    }
  }
  let store: Store;
  try {
    store = await writeStore((current) => {
      if (patches.length > 0) {
        const known = new Set(current.feeds.map((feed) => feed.id));
        const unknownIds = patches
          .map((patch) => (typeof patch?.id === "string" ? patch.id.trim() : ""))
          .filter((id) => id && !known.has(id));
        if (unknownIds.length > 0) throw new UnknownFeeds(unknownIds);
      }

      const next = { ...current };

      if (typeof body.title === "string") {
        const title = body.title.trim().slice(0, TITLE_MAX);
        if (title) next.title = title;
      }

      const wasDemo = Boolean(current.demo);
      const priorMode = current.demoMode ?? "showreel";
      if (typeof body.demo === "boolean") next.demo = body.demo;
      if (body.demoMode === "showreel" || body.demoMode === "full") next.demoMode = body.demoMode;
      // The showreel story is a pure function of (now - demoOrigin), so switching
      // it on (or back to showreel) restarts it at step 0 on both screens.
      const hasOrigin = typeof next.demoOrigin === "number" && next.demoOrigin > 0;
      if (next.demo && (!wasDemo || !hasOrigin || (next.demoMode ?? "showreel") !== priorMode)) {
        next.demoOrigin = Date.now();
      }
      if (quiet !== undefined) next.quiet = quiet;
      if (body.orientation === "portrait" || body.orientation === "landscape") {
        next.orientation = body.orientation;
      }
      // Stored only when off, so a default store stays as it was.
      if (body.apiOnScreens === true) delete next.apiOnScreens;
      else if (body.apiOnScreens === false) next.apiOnScreens = false;
      if (typeof body.pollIntervalMs === "number" && Number.isFinite(body.pollIntervalMs)) {
        next.pollIntervalMs = Math.round(clamp(body.pollIntervalMs, 5000, 10000));
      }

      if (themePatch) {
        if (themePatch.theme !== undefined) {
          if (themePatch.theme === "phosphor" && body.customBg === undefined && body.customGlow === undefined) {
            delete next.theme;
          } else {
            next.theme = themePatch.theme;
          }
        }
        if (themePatch.customBg !== undefined) next.customBg = themePatch.customBg;
        if (themePatch.customGlow !== undefined) next.customGlow = themePatch.customGlow;
      }
      // Stored only when not classic, so a default store stays as it was.
      if (body.face === DEFAULT_FACE_KEY) delete next.face;
      else if (typeof body.face === "string") next.face = body.face;

      if (patches.length > 0) {
        const feeds = [...current.feeds];
        for (const patch of patches) {
          const id = typeof patch?.id === "string" ? patch.id.trim() : "";
          const idx = id ? feeds.findIndex((feed) => feed.id === id) : -1;
          if (idx < 0) continue;
          const prev = feeds[idx];
          const thresholds = parseThresholds(patch, prev);
          if (thresholds === "invalid") throw new InvalidThresholds(id);
          const label = typeof patch.label === "string" ? patch.label.trim().slice(0, LABEL_MAX) : "";
          const short = typeof patch.short === "string" ? patch.short.trim() : "";
          const limits = parseLimits(patch.limits);
          feeds[idx] = {
            ...prev,
            label: label || prev.label,
            short: (short || prev.short).slice(0, SHORT_MAX).toUpperCase(),
            limits: limits ?? prev.limits,
            ghost: typeof patch.ghost === "boolean" ? patch.ghost : prev.ghost,
            group: parseGroup(patch.group) ?? prev.group,
            enabled: typeof patch.enabled === "boolean" ? patch.enabled : prev.enabled,
            warnAt: thresholds?.warnAt ?? prev.warnAt,
            critAt: thresholds?.critAt ?? prev.critAt,
          };
        }
        next.feeds = feeds;
      }

      return next;
    });
  } catch (err) {
    if (err instanceof InvalidThresholds) {
      return NextResponse.json(
        { error: `Alert thresholds for ${err.message} must be 1-100 with warn below crit.` },
        { status: 400 },
      );
    }
    if (err instanceof UnknownFeeds) {
      return NextResponse.json(
        { error: `Unknown feed id(s): ${err.ids.join(", ")}` },
        { status: 404 },
      );
    }
    throw err;
  }

  return NextResponse.json(await configPayload(store));
}

/**
 * Creates a feed. With `source`, restores a built-in provider that was removed from
 * the store (its default config comes back; the credential is whatever is stored).
 * Otherwise creates a manual feed; values arrive later via POST /api/ingest.
 */
export async function POST(request: Request) {
  const denied = await adminGuard(request);
  if (denied) return denied;

  const body = (await request.json().catch(() => null)) as {
    label?: unknown;
    short?: unknown;
    unit?: unknown;
    limits?: unknown;
    source?: unknown;
    group?: unknown;
  } | null;

  if (typeof body?.source === "string" && body.source !== "manual") {
    const preset = DEFAULT_FEEDS.find((feed) => feed.source === body.source);
    if (!preset) {
      return NextResponse.json({ error: `Unknown provider: ${body.source}` }, { status: 400 });
    }
    let duplicate = false;
    let full = false;
    const store = await writeStore((current) => {
      if (current.feeds.some((feed) => feed.source === preset.source)) {
        duplicate = true;
        return current;
      }
      if (current.feeds.length >= FEEDS_MAX) {
        full = true;
        return current;
      }
      const id = uniqueId(preset.id, current.feeds.map((feed) => feed.id));
      return {
        ...current,
        feeds: [...current.feeds, { ...preset, id }],
        state: { ...current.state, [id]: { windows: emptyWindows(Date.now()) } },
      };
    });
    if (duplicate) {
      return NextResponse.json(
        { error: `${preset.label} is already in the roster — enable it instead.` },
        { status: 400 },
      );
    }
    if (full) {
      return NextResponse.json(
        { error: `Feed limit reached (${FEEDS_MAX}). Delete a feed first.` },
        { status: 400 },
      );
    }
    return NextResponse.json(await configPayload(store));
  }

  const label = typeof body?.label === "string" ? body.label.trim().slice(0, LABEL_MAX) : "";
  const limits = parseLimits(body?.limits);
  if (!label || !limits) {
    return NextResponse.json(
      { error: "Need a label and positive hour/day/week limits." },
      { status: 400 },
    );
  }

  const short = typeof body?.short === "string" ? body.short.trim() : "";
  const unit = typeof body?.unit === "string" ? body.unit.trim() : "";

  let full = false;
  const store = await writeStore((current) => {
    if (current.feeds.length >= FEEDS_MAX) {
      full = true;
      return current;
    }
    const id = uniqueId(
      slugify(label),
      current.feeds.map((feed) => feed.id),
    );
    const manualCount = current.feeds.filter((feed) => (feed.source ?? "manual") === "manual").length;
    const feed: FeedConfig = {
      id,
      label,
      short: (short || label).slice(0, SHORT_MAX).toUpperCase(),
      unit: (unit || "units").slice(0, UNIT_MAX),
      color: customFeedColor(manualCount),
      limits,
      // Custom feeds move only when something posts to /api/ingest — no simulated burn.
      burnPerMinute: 0,
      source: "manual",
      group: parseGroup(body?.group) ?? "sub",
    };
    return {
      ...current,
      feeds: [...current.feeds, feed],
      state: { ...current.state, [id]: { windows: emptyWindows(Date.now()) } },
    };
  });

  if (full) {
    return NextResponse.json(
      { error: `Feed limit reached (${FEEDS_MAX}). Delete a feed first.` },
      { status: 400 },
    );
  }
  return NextResponse.json(await configPayload(store));
}

/** Only manual feeds are removable — built-in provider feeds can be disabled instead. */
export async function DELETE(request: Request) {
  const denied = await adminGuard(request);
  if (denied) return denied;

  const id = new URL(request.url).searchParams.get("id")?.trim();
  if (!id) return NextResponse.json({ error: "Missing feed id." }, { status: 400 });

  let found = false;
  let manual = false;
  const store = await writeStore((prev) => {
    const feed = prev.feeds.find((item) => item.id === id);
    found = Boolean(feed);
    manual = (feed?.source ?? "manual") === "manual";
    if (!feed || !manual) return prev;
    const state = { ...prev.state };
    delete state[id];
    // Alert state is rebuilt each collector run, but prune eagerly so a deleted
    // feed's stale level cannot linger in snapshots until the next run.
    const alerts = { ...prev.alerts };
    delete alerts[id];
    return {
      ...prev,
      feeds: prev.feeds.filter((item) => item.id !== id),
      state,
      alerts,
    };
  });

  if (!found) return NextResponse.json({ error: `Unknown feed id: ${id}` }, { status: 404 });
  if (!manual) {
    return NextResponse.json(
      { error: "Provider feeds cannot be deleted — turn the feed off instead." },
      { status: 403 },
    );
  }

  return NextResponse.json(await configPayload(store));
}
