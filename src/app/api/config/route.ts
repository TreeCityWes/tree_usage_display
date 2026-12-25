import { NextResponse } from "next/server";
import { adminGuard } from "@/lib/admin-auth";
import { emptyWindows, slugify, uniqueId } from "@/lib/quotas";
import { readStore, writeStore } from "@/lib/store";
import { DEFAULT_FEEDS } from "@/lib/seed";
import { SECRET_FIELDS, secretStatuses } from "@/lib/secrets";
import { configuredSources } from "@/lib/collectors/configured";
import { FACE_KEYS, findFace, isValidFaceKey } from "@/lib/faces";
import { FEEDS_MAX, LABEL_MAX, SHORT_MAX, UNIT_MAX } from "@/lib/backup";
import { activeLook } from "@/lib/programme";
import { SettingError } from "@/lib/setting-error";
import { alertPrefs, DEFAULT_CLOCK } from "@/lib/settings";
import { customFeedColor, THEME_KEYS } from "@/lib/theme";
import type { FeedConfig, QuietHours, Store } from "@/lib/types";
import {
  applyConfigPatch,
  type ConfigPatch,
  parseThemePatch,
  publicFeed,
  parseGroup,
  parseQuiet,
  parseLimits,
  InvalidThresholds,
  UnknownFeeds,
} from "@/lib/config-patch";

export const dynamic = "force-dynamic";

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
    savedThemes: store.savedThemes ?? [],
    programme: store.programme ?? { mode: "off" },
    // What the screens show right now, by the server's clock (a browser may be in another time zone).
    look: activeLook(store, Date.now()),
    clock: { ...DEFAULT_CLOCK, ...store.clock },
    alertPrefs: alertPrefs(store),
    order: store.feeds.map((feed) => feed.id),
    customOrder: store.customOrder === true,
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

  const body = (await request.json().catch(() => null)) as ConfigPatch | null;

  if (!body) return NextResponse.json({ error: "Invalid JSON." }, { status: 400 });

  if (body.face !== undefined && (typeof body.face !== "string" || !isValidFaceKey(body.face))) {
    return NextResponse.json({ error: `face must be one of: ${FACE_KEYS.join(", ")}.` }, { status: 400 });
  }

  const themePatch = parseThemePatch(body);
  if (themePatch === "invalid") {
    return NextResponse.json(
      {
        error:
          "customBg and customGlow must be #rrggbb hex.",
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
  let store: Store;
  try {
    store = await writeStore((current) => applyConfigPatch(current, body, themePatch, quiet));
  } catch (err) {
    if (err instanceof SettingError) return NextResponse.json({ error: err.message }, { status: 400 });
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
