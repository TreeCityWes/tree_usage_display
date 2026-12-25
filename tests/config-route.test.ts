import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_TITLE } from "@/lib/seed";

const BASE = "http://localhost/api/config";

type ConfigResponse = {
  title: string;
  demo: boolean;
  quiet: { start: string; end: string } | null;
  pollIntervalMs: number;
  orientation: "portrait" | "landscape";
  feeds: {
    id: string;
    label: string;
    short: string;
    unit: string;
    limits: Record<string, number>;
    ghost: boolean;
    enabled: boolean;
    source: string;
    group: "api" | "sub";
    warnAt: number;
    critAt: number;
  }[];
  secrets: Record<string, { set: boolean; hint: string; source: string }>;
};

describe("/api/config", () => {
  let storeDir: string;
  const originalToken = process.env.QUOTA_TOKEN;

  beforeEach(async () => {
    storeDir = await mkdtemp(path.join(os.tmpdir(), "config-test-"));
    process.env.STORE_DIR = storeDir;
    // Config routes are auth-strict now; the machine-token path is the easiest
    // way for tests to authenticate (the helpers send it by default).
    process.env.QUOTA_TOKEN = "test-admin";
    vi.resetModules();
  });

  afterEach(async () => {
    delete process.env.STORE_DIR;
    if (originalToken === undefined) delete process.env.QUOTA_TOKEN;
    else process.env.QUOTA_TOKEN = originalToken;
    await rm(storeDir, { recursive: true, force: true });
  });

  const importRoute = () => import("../src/app/api/config/route");
  const importSecretsRoute = () => import("../src/app/api/config/secrets/route");

  const AUTH = { "x-quota-token": "test-admin" };

  function get(headers: Record<string, string> = AUTH) {
    return new Request(BASE, { headers });
  }

  function patch(body: unknown, headers: Record<string, string> = AUTH) {
    return new Request(BASE, {
      method: "PATCH",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    });
  }

  function post(body: unknown, headers: Record<string, string> = AUTH) {
    return new Request(BASE, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    });
  }

  function del(id: string, headers: Record<string, string> = AUTH) {
    return new Request(`${BASE}?id=${encodeURIComponent(id)}`, { method: "DELETE", headers });
  }

  const CUSTOM = { label: "Build Minutes", short: "build min", unit: "min", limits: { hour: 10, day: 100, week: 500 } };

  it("GET returns the title, public feed fields, and masked secret status", async () => {
    const { GET } = await importRoute();
    const body = (await (await GET(get())).json()) as ConfigResponse;
    expect(body.title).toBe(DEFAULT_TITLE);
    expect(body.feeds.map((feed) => feed.id)).toContain("claude");
    expect(body.feeds[0]).toHaveProperty("color", "#36ff9a");
    expect(body.secrets.ZAI_API_KEY).toEqual({ set: false, hint: "", source: "none" });
  });

  it("PATCH merges a title and leaves feeds untouched", async () => {
    const { GET, PATCH } = await importRoute();
    const before = (await (await GET(get())).json()) as ConfigResponse;
    const res = await PATCH(patch({ title: "wes rig" }));
    const body = (await res.json()) as ConfigResponse;
    expect(res.status).toBe(200);
    expect(body.title).toBe("wes rig");
    expect(body.feeds.map((f) => f.label)).toEqual(before.feeds.map((f) => f.label));
  });

  it("PATCH caps the title at 14 characters and ignores an empty one", async () => {
    const { PATCH } = await importRoute();
    const long = (await (await PATCH(patch({ title: "a very long title indeed" }))).json()) as ConfigResponse;
    expect(long.title).toBe("a very long ti");
    const blank = (await (await PATCH(patch({ title: "   " }))).json()) as ConfigResponse;
    expect(blank.title).toBe("a very long ti");
  });

  it("PATCH merges only the supplied feed fields, upper-casing short", async () => {
    const { PATCH } = await importRoute();
    const body = (await (
      await PATCH(patch({ feeds: [{ id: "kimi", label: "Kimi Allegretto", short: "my kimi" }] }))
    ).json()) as ConfigResponse;
    const kimi = body.feeds.find((feed) => feed.id === "kimi");
    expect(kimi?.label).toBe("Kimi Allegretto");
    expect(kimi?.short).toBe("MY KIMI");
    expect(kimi?.ghost).toBe(false);
    // Other feeds keep their seeded names.
    expect(body.feeds.find((feed) => feed.id === "claude")?.label).toBe("Claude");
  });

  it("PATCH toggles ghost and persists the rename across a reload", async () => {
    const { PATCH } = await importRoute();
    await PATCH(patch({ feeds: [{ id: "openai", ghost: false, label: "Work Org" }] }));

    // Fresh module graph = re-read from disk = migrateStore runs again.
    vi.resetModules();
    const reloaded = await importRoute();
    const body = (await (await reloaded.GET(get())).json()) as ConfigResponse;
    const openai = body.feeds.find((feed) => feed.id === "openai");
    expect(openai?.label).toBe("Work Org");
    expect(openai?.ghost).toBe(false);
  });

  it("GET reports every feed enabled on a fresh store", async () => {
    const { GET } = await importRoute();
    const body = (await (await GET(get())).json()) as ConfigResponse;
    expect(body.feeds.every((feed) => feed.enabled)).toBe(true);
  });

  it("PATCH toggles enabled and keeps it across a reload", async () => {
    const { PATCH } = await importRoute();
    const off = (await (await PATCH(patch({ feeds: [{ id: "grok", enabled: false }] }))).json()) as ConfigResponse;
    expect(off.feeds.find((feed) => feed.id === "grok")?.enabled).toBe(false);
    expect(off.feeds.find((feed) => feed.id === "claude")?.enabled).toBe(true);

    vi.resetModules();
    const reloaded = await importRoute();
    const body = (await (await reloaded.GET(get())).json()) as ConfigResponse;
    expect(body.feeds.find((feed) => feed.id === "grok")?.enabled).toBe(false);
  });

  it("a disabled feed leaves the device payload and the alert count", async () => {
    const { PATCH } = await importRoute();
    const { readStore, writeStore } = await import("../src/lib/store");
    const { toDevicePayload, toSnapshot } = await import("../src/lib/quotas");

    await PATCH(patch({ feeds: [{ id: "claude", enabled: false }] }));
    // Seed usage directly — /api/ingest rejects collector feeds.
    await writeStore((store) => {
      const now = Date.now();
      return {
        ...store,
        state: {
          ...store.state,
          claude: {
            windows: {
              hour: { used: 95, startedAt: now, resetAt: now + 3_600_000, code: "5H" },
              day: { used: 0, startedAt: now },
              week: { used: 0, startedAt: now },
            },
            metered: ["hour" as const],
          },
        },
      };
    });

    const now = Date.now();
    const store = await readStore();
    // Usage still accrues while off — it just does not reach the device or the badge.
    expect(store.state.claude.windows.hour.used).toBe(95);
    const device = toDevicePayload(store, now);
    expect(device.f.some((feed) => feed.id === "claude")).toBe(false);
    expect(device.a).toBe(0);
    expect(toSnapshot(store, now).alerts).toBe(0);

    await PATCH(patch({ feeds: [{ id: "claude", enabled: true }] }));
    const back = toDevicePayload(await readStore(), Date.now());
    expect(back.f.some((feed) => feed.id === "claude")).toBe(true);
    expect(back.a).toBe(1);
  });

  it("POST creates a manual feed with a slugged id, seeded state, and a palette color", async () => {
    const { POST } = await importRoute();
    const { readStore } = await import("../src/lib/store");
    const res = await POST(post(CUSTOM));
    const body = (await res.json()) as ConfigResponse;
    expect(res.status).toBe(200);

    const created = body.feeds.find((feed) => feed.id === "build-minutes");
    expect(created).toMatchObject({
      label: "Build Minutes",
      short: "BUILD MIN",
      unit: "min",
      source: "manual",
      enabled: true,
      ghost: false,
      limits: { hour: 10, day: 100, week: 500 },
    });

    const store = await readStore();
    expect(store.state["build-minutes"].windows.week.used).toBe(0);
    expect(store.feeds.find((feed) => feed.id === "build-minutes")?.color).toMatch(/^#[0-9a-f]{6}$/);
    // No simulated burn: a custom feed only moves when something posts to /api/ingest.
    expect(store.feeds.find((feed) => feed.id === "build-minutes")?.burnPerMinute).toBe(0);
  });

  it("POST uniquifies a colliding id and rejects a missing label or limits", async () => {
    const { POST } = await importRoute();
    await POST(post(CUSTOM));
    const second = (await (await POST(post(CUSTOM))).json()) as ConfigResponse;
    expect(second.feeds.map((feed) => feed.id)).toContain("build-minutes-2");

    expect((await POST(post({ ...CUSTOM, label: "  " }))).status).toBe(400);
    expect((await POST(post({ label: "No Limits" }))).status).toBe(400);
    expect((await POST(post({ ...CUSTOM, limits: { hour: 0, day: 1, week: 1 } }))).status).toBe(400);
  });

  it("DELETE removes a manual feed and its state", async () => {
    const { DELETE, POST } = await importRoute();
    const { readStore } = await import("../src/lib/store");
    await POST(post(CUSTOM));

    const res = await DELETE(del("build-minutes"));
    const body = (await res.json()) as ConfigResponse;
    expect(res.status).toBe(200);
    expect(body.feeds.some((feed) => feed.id === "build-minutes")).toBe(false);

    const store = await readStore();
    expect(store.state["build-minutes"]).toBeUndefined();
  });

  it("caps labels at 48 characters on create and on rename", async () => {
    const { PATCH, POST } = await importRoute();
    const long = "L".repeat(80);
    const created = (await (await POST(post({ ...CUSTOM, label: long }))).json()) as ConfigResponse;
    const feed = created.feeds.find((f) => f.source === "manual");
    expect(feed?.label).toBe("L".repeat(48));

    const renamed = (await (
      await PATCH(patch({ feeds: [{ id: "kimi", label: `kimi ${long}` }] }))
    ).json()) as ConfigResponse;
    expect(renamed.feeds.find((f) => f.id === "kimi")?.label).toHaveLength(48);
  });

  it("refuses new feeds past the 32-feed cap, manual and restore alike", async () => {
    const { POST } = await importRoute();
    const { writeStore } = await import("../src/lib/store");
    const { emptyWindows } = await import("../src/lib/quotas");
    // Pad the roster to the cap with manual feeds (and drop grok so a restore
    // attempt has something to restore).
    await writeStore((store) => {
      const feeds = store.feeds.filter((feed) => feed.source !== "grok");
      const state = { ...store.state };
      const template = feeds.find((feed) => feed.source === "manual") ?? feeds[0];
      while (feeds.length < 32) {
        const id = `pad-${feeds.length}`;
        feeds.push({ ...template, id, label: id, source: "manual" });
        state[id] = { windows: emptyWindows(Date.now()) };
      }
      return { ...store, feeds, state };
    });

    expect((await POST(post(CUSTOM))).status).toBe(400);
    expect((await POST(post({ source: "grok" }))).status).toBe(400);
  });

  it("DELETE prunes the feed's alert entry along with its state", async () => {
    const { DELETE, POST } = await importRoute();
    const { readStore, writeStore } = await import("../src/lib/store");
    await POST(post(CUSTOM));
    await writeStore((store) => ({
      ...store,
      alerts: { ...store.alerts, "build-minutes": { level: "crit" as const } },
    }));

    await DELETE(del("build-minutes"));
    const store = await readStore();
    expect(store.state["build-minutes"]).toBeUndefined();
    expect(store.alerts?.["build-minutes"]).toBeUndefined();
  });

  it("DELETE refuses a built-in provider feed with 403 and an unknown id with 404", async () => {
    const { DELETE, GET } = await importRoute();
    const forbidden = await DELETE(del("claude"));
    expect(forbidden.status).toBe(403);
    expect((await DELETE(del("nope"))).status).toBe(404);
    expect((await DELETE(new Request(BASE, { method: "DELETE", headers: AUTH }))).status).toBe(400);

    const body = (await (await GET(get())).json()) as ConfigResponse;
    expect(body.feeds.some((feed) => feed.id === "claude")).toBe(true);
  });

  it("POST and DELETE honor the QUOTA_TOKEN guard", async () => {
    process.env.QUOTA_TOKEN = "secret-token";
    const { DELETE, POST } = await importRoute();
    expect((await POST(post(CUSTOM))).status).toBe(401);
    const ok = await POST(post(CUSTOM, { "x-quota-token": "secret-token" }));
    expect(ok.status).toBe(200);
    expect((await DELETE(del("build-minutes"))).status).toBe(401);
    expect((await DELETE(del("build-minutes", { "x-quota-token": "secret-token" }))).status).toBe(200);
  });

  it("PATCH rejects an unknown feed id with 404 and writes nothing", async () => {
    const { GET, PATCH } = await importRoute();
    const before = (await (await GET(get())).json()) as ConfigResponse;
    const res = await PATCH(
      patch({ title: "should-not-land", feeds: [{ id: "nope", label: "X" }, { id: "claude", label: "Renamed" }] }),
    );
    expect(res.status).toBe(404);
    const after = (await (await GET(get())).json()) as ConfigResponse;
    expect(after.title).toBe(before.title);
    expect(after.feeds.find((feed) => feed.id === "claude")?.label).toBe("Claude");
  });

  it("PATCH honors QUOTA_TOKEN via the X-Quota-Token header", async () => {
    process.env.QUOTA_TOKEN = "secret-token";
    const { GET, PATCH } = await importRoute();
    expect((await PATCH(patch({ title: "nope" }))).status).toBe(401);
    const ok = await PATCH(patch({ title: "allowed" }, { "x-quota-token": "secret-token" }));
    expect(ok.status).toBe(200);
    const body = (await (
      await GET(get({ "x-quota-token": "secret-token" }))
    ).json()) as ConfigResponse;
    expect(body.title).toBe("allowed");
  });

  it("PUT /secrets stores an allowlisted key and reports it masked", async () => {
    const { PUT } = await importSecretsRoute();
    const res = await PUT(
      new Request(`${BASE}/secrets`, {
        method: "PUT",
        headers: { "content-type": "application/json", ...AUTH },
        body: JSON.stringify({ ZAI_API_KEY: "zai-key-1234" }),
      }),
    );
    const body = (await res.json()) as { secrets: ConfigResponse["secrets"] };
    expect(res.status).toBe(200);
    expect(body.secrets.ZAI_API_KEY).toEqual({ set: true, hint: "····1234", source: "file" });
    expect(JSON.stringify(body)).not.toContain("zai-key-1234");
  });

  it("PUT /secrets rejects a name outside the allowlist", async () => {
    const { PUT } = await importSecretsRoute();
    const res = await PUT(
      new Request(`${BASE}/secrets`, {
        method: "PUT",
        headers: { "content-type": "application/json", ...AUTH },
        body: JSON.stringify({ QUOTA_TOKEN: "hijack" }),
      }),
    );
    expect(res.status).toBe(400);
  });

  it("PUT /secrets honors the QUOTA_TOKEN guard", async () => {
    process.env.QUOTA_TOKEN = "secret-token";
    const { PUT } = await importSecretsRoute();
    const res = await PUT(
      new Request(`${BASE}/secrets`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ZAI_API_KEY: "x" }),
      }),
    );
    expect(res.status).toBe(401);
  });

  it("GET reports the default thresholds, demo off, and no quiet hours", async () => {
    const { GET } = await importRoute();
    const body = (await (await GET(get())).json()) as ConfigResponse;
    expect(body.demo).toBe(false);
    expect(body.quiet).toBeNull();
    expect(body.feeds.every((feed) => feed.warnAt === 70 && feed.critAt === 90)).toBe(true);
  });

  it("PATCH stores per-feed thresholds and keeps them across a reload", async () => {
    const { PATCH } = await importRoute();
    const body = (await (
      await PATCH(patch({ feeds: [{ id: "zai", warnAt: 50, critAt: 65 }] }))
    ).json()) as ConfigResponse;
    expect(body.feeds.find((feed) => feed.id === "zai")).toMatchObject({ warnAt: 50, critAt: 65 });
    expect(body.feeds.find((feed) => feed.id === "kimi")).toMatchObject({ warnAt: 70, critAt: 90 });

    vi.resetModules();
    const reloaded = await importRoute();
    const after = (await (await reloaded.GET(get())).json()) as ConfigResponse;
    expect(after.feeds.find((feed) => feed.id === "zai")).toMatchObject({ warnAt: 50, critAt: 65 });
  });

  it("PATCH resolves a one-sided threshold against what is stored", async () => {
    const { PATCH } = await importRoute();
    await PATCH(patch({ feeds: [{ id: "zai", warnAt: 40, critAt: 60 }] }));
    const body = (await (await PATCH(patch({ feeds: [{ id: "zai", critAt: 55 }] }))).json()) as ConfigResponse;
    expect(body.feeds.find((feed) => feed.id === "zai")).toMatchObject({ warnAt: 40, critAt: 55 });
  });

  it("PATCH rejects out-of-range or inverted thresholds without writing", async () => {
    const { GET, PATCH } = await importRoute();
    for (const bad of [{ warnAt: 0 }, { critAt: 101 }, { warnAt: 80, critAt: 60 }, { warnAt: 70, critAt: 70 }]) {
      const res = await PATCH(patch({ title: "nope", feeds: [{ id: "zai", ...bad }] }));
      expect(res.status).toBe(400);
    }
    const body = (await (await GET(get())).json()) as ConfigResponse;
    expect(body.title).toBe(DEFAULT_TITLE);
    expect(body.feeds.find((feed) => feed.id === "zai")).toMatchObject({ warnAt: 70, critAt: 90 });
  });

  it("PATCH toggles demo mode and only fakes the device payload", async () => {
    const { PATCH } = await importRoute();
    const { readStore } = await import("../src/lib/store");
    const { toSnapshot } = await import("../src/lib/quotas");

    const on = (await (await PATCH(patch({ demo: true }))).json()) as ConfigResponse;
    expect(on.demo).toBe(true);
    const snapshot = toSnapshot(await readStore(), Date.now());
    expect(snapshot.device.demo).toBe(1);
    expect(snapshot.device.f.some((feed) => feed.p > 0)).toBe(true);
    expect(snapshot.feeds.every((feed) => feed.worstPct === 0)).toBe(true);

    const off = (await (await PATCH(patch({ demo: false }))).json()) as ConfigResponse;
    expect(off.demo).toBe(false);
    expect(toSnapshot(await readStore(), Date.now()).device.demo).toBe(0);
  });

  it("PATCH restarts the showreel when demo turns on and switches to the full-roster QA demo", async () => {
    const { PATCH } = await importRoute();
    const { readStore } = await import("../src/lib/store");
    const { toDevicePayload } = await import("../src/lib/quotas");

    const before = Date.now();
    const on = (await (await PATCH(patch({ demo: true }))).json()) as ConfigResponse & { demoMode: string };
    expect(on.demoMode).toBe("showreel");
    const first = await readStore();
    expect(first.demoOrigin).toBeGreaterThanOrEqual(before);
    const showreel = toDevicePayload(first, Date.now());
    expect(showreel.do).toBe(first.demoOrigin);
    expect(showreel.f[0].id).toBe("anthropic");

    // Unrelated saves while demo is on keep the story running.
    await PATCH(patch({ pollIntervalMs: 8000 }));
    expect((await readStore()).demoOrigin).toBe(first.demoOrigin);

    const full = (await (await PATCH(patch({ demoMode: "full" }))).json()) as { demoMode: string };
    expect(full.demoMode).toBe("full");
    const fullStore = await readStore();
    const fullPayload = toDevicePayload(fullStore, Date.now());
    expect(fullPayload.f.map((f) => f.id)).not.toEqual(["anthropic", "openai", "grok", "kimi-api"]);
    // The QA demo is not the showreel: no origin on the wire, so screens do not pin a feed.
    expect(fullPayload.do).toBeUndefined();

    // Back to the showreel: the story restarts from the opening frame.
    const switchedAt = Date.now();
    await PATCH(patch({ demoMode: "showreel" }));
    const restarted = await readStore();
    expect(restarted.demoOrigin).toBeGreaterThanOrEqual(switchedAt);
    expect(toDevicePayload(restarted, Date.now()).do).toBe(restarted.demoOrigin);
    await PATCH(patch({ demoMode: "full" }));

    // Junk modes are ignored.
    await PATCH(patch({ demoMode: "nope" }));
    expect((await readStore()).demoMode).toBe("full");
  });

  it("PATCH rounds thresholds to whole percents and rejects pairs that collapse", async () => {
    const { PATCH } = await importRoute();
    const body = (await (
      await PATCH(patch({ feeds: [{ id: "zai", warnAt: 49.6, critAt: 74.4 }] }))
    ).json()) as ConfigResponse;
    expect(body.feeds.find((feed) => feed.id === "zai")).toMatchObject({ warnAt: 50, critAt: 74 });
    expect((await PATCH(patch({ feeds: [{ id: "zai", warnAt: 70.2, critAt: 70.4 }] }))).status).toBe(400);
  });

  it("PATCH stores quiet hours and rejects malformed times", async () => {
    const { PATCH } = await importRoute();
    const saved = (await (
      await PATCH(patch({ quiet: { start: "23:00", end: "07:00" } }))
    ).json()) as ConfigResponse;
    expect(saved.quiet).toEqual({ start: "23:00", end: "07:00" });

    for (const bad of [{ start: "25:00", end: "07:00" }, { start: "7:00", end: "09:00" }, { start: "23:00" }, "23:00"]) {
      expect((await PATCH(patch({ quiet: bad }))).status).toBe(400);
    }
    const still = (await (await PATCH(patch({ title: "wes rig" }))).json()) as ConfigResponse;
    expect(still.quiet).toEqual({ start: "23:00", end: "07:00" });

    const cleared = (await (await PATCH(patch({ quiet: null }))).json()) as ConfigResponse;
    expect(cleared.quiet).toBeNull();
  });

  it("GET reports the poll interval and PATCH clamps it to 5-10 seconds", async () => {
    const { GET, PATCH } = await importRoute();
    const before = (await (await GET(get())).json()) as ConfigResponse;
    expect(before.pollIntervalMs).toBeGreaterThanOrEqual(5000);
    expect(before.pollIntervalMs).toBeLessThanOrEqual(10000);

    const set = (await (await PATCH(patch({ pollIntervalMs: 6000 }))).json()) as ConfigResponse;
    expect(set.pollIntervalMs).toBe(6000);

    const low = (await (await PATCH(patch({ pollIntervalMs: 1000 }))).json()) as ConfigResponse;
    expect(low.pollIntervalMs).toBe(5000);
    const high = (await (await PATCH(patch({ pollIntervalMs: 60000 }))).json()) as ConfigResponse;
    expect(high.pollIntervalMs).toBe(10000);

    // Non-numbers are ignored, not applied or errored.
    const junk = await PATCH(patch({ pollIntervalMs: "fast" }));
    expect(junk.status).toBe(200);
    expect(((await junk.json()) as ConfigResponse).pollIntervalMs).toBe(10000);
  });

  it("GET reports portrait orientation and seeded page groups", async () => {
    const { GET } = await importRoute();
    const body = (await (await GET(get())).json()) as ConfigResponse;
    expect(body.orientation).toBe("portrait");
    expect(body.feeds.find((feed) => feed.id === "claude")?.group).toBe("sub");
    expect(body.feeds.find((feed) => feed.id === "openai")?.group).toBe("api");
    expect(body.feeds.find((feed) => feed.id === "anthropic")?.group).toBe("api");
  });

  it("PATCH stores the orientation, rejects junk, and feeds it to the device payload", async () => {
    const { PATCH } = await importRoute();
    const body = (await (await PATCH(patch({ orientation: "landscape" }))).json()) as ConfigResponse;
    expect(body.orientation).toBe("landscape");
    expect((await PATCH(patch({ orientation: "sideways" }))).status).toBe(400);

    const { readStore } = await import("../src/lib/store");
    const { toDevicePayload } = await import("../src/lib/quotas");
    expect(toDevicePayload(await readStore(), Date.now()).o).toBe(1);

    vi.resetModules();
    const reloaded = await importRoute();
    const after = (await (await reloaded.GET(get())).json()) as ConfigResponse;
    expect(after.orientation).toBe("landscape");
  });

  it("PATCH hides API feeds from the screens, keeps it across a reload, and ignores junk", async () => {
    const { GET, PATCH } = await importRoute();
    const { readStore } = await import("../src/lib/store");
    type WithApi = ConfigResponse & { apiOnScreens: boolean };

    expect(((await (await GET(get())).json()) as WithApi).apiOnScreens).toBe(true);
    const off = (await (await PATCH(patch({ apiOnScreens: false }))).json()) as WithApi;
    expect(off.apiOnScreens).toBe(false);
    expect((await readStore()).apiOnScreens).toBe(false);

    // Junk and unrelated saves leave it alone.
    await PATCH(patch({ apiOnScreens: "yes", title: "wes rig" }));
    expect((await readStore()).apiOnScreens).toBe(false);

    vi.resetModules();
    const reloaded = await importRoute();
    expect(((await (await reloaded.GET(get())).json()) as WithApi).apiOnScreens).toBe(false);

    // Back on: the key is dropped, so the store matches one that never had it.
    const on = (await (await reloaded.PATCH(patch({ apiOnScreens: true }))).json()) as WithApi;
    expect(on.apiOnScreens).toBe(true);
    const { readStore: reread } = await import("../src/lib/store");
    expect(await reread()).not.toHaveProperty("apiOnScreens");
  });

  it("PATCH moves a feed between device pages and POST honors the page choice", async () => {
    const { PATCH, POST } = await importRoute();
    const moved = (await (
      await PATCH(patch({ feeds: [{ id: "grok", group: "sub" }] }))
    ).json()) as ConfigResponse;
    expect(moved.feeds.find((feed) => feed.id === "grok")?.group).toBe("sub");

    // Junk group values are ignored, not applied.
    const junk = (await (
      await PATCH(patch({ feeds: [{ id: "grok", group: "diagonal" }] }))
    ).json()) as ConfigResponse;
    expect(junk.feeds.find((feed) => feed.id === "grok")?.group).toBe("sub");

    const manual = (await (await POST(post(CUSTOM))).json()) as ConfigResponse;
    expect(manual.feeds.find((feed) => feed.id === "build-minutes")?.group).toBe("sub");
    const api = (await (
      await POST(post({ ...CUSTOM, label: "API Thing", group: "api" }))
    ).json()) as ConfigResponse;
    expect(api.feeds.find((feed) => feed.id === "api-thing")?.group).toBe("api");
  });

  it("POST {source} restores a removed provider feed from the defaults", async () => {
    const { GET, POST } = await importRoute();
    const { writeStore } = await import("../src/lib/store");
    // Built-ins cannot be deleted through the API; simulate a hand-edited store.
    await writeStore((store) => ({
      ...store,
      feeds: store.feeds.filter((feed) => feed.source !== "grok"),
    }));
    const gone = (await (await GET(get())).json()) as ConfigResponse;
    expect(gone.feeds.some((feed) => feed.source === "grok")).toBe(false);

    const res = await POST(post({ source: "grok" }));
    const body = (await res.json()) as ConfigResponse;
    expect(res.status).toBe(200);
    const grok = body.feeds.find((feed) => feed.source === "grok");
    expect(grok).toMatchObject({ source: "grok", enabled: true });

    const { readStore } = await import("../src/lib/store");
    const store = await readStore();
    expect(store.state[grok!.id].windows.hour.used).toBe(0);
  });

  it("POST {source} rejects an unknown provider and a duplicate", async () => {
    const { POST } = await importRoute();
    expect((await POST(post({ source: "gemini" }))).status).toBe(400);
    // Every default provider is already seeded, so restoring one is a duplicate.
    expect((await POST(post({ source: "kimi" }))).status).toBe(400);
  });

  it("older stores without the new fields load with sane defaults", async () => {
    const { readStore, writeStore } = await import("../src/lib/store");
    const before = await readStore();
    // Strip everything the newer features added, the way a store written last release looks.
    await writeStore((store) => ({
      ...store,
      demo: undefined,
      quiet: undefined,
      alerts: undefined,
      collectors: undefined,
    }));
    expect(before.feeds.length).toBeGreaterThan(0);

    vi.resetModules();
    const { GET } = await importRoute();
    const body = (await (await GET(get())).json()) as ConfigResponse;
    expect(body.demo).toBe(false);
    expect(body.quiet).toBeNull();
    expect(body.feeds.every((feed) => feed.warnAt === 70 && feed.critAt === 90)).toBe(true);

    const { toDevicePayload } = await import("../src/lib/quotas");
    const { readStore: reread } = await import("../src/lib/store");
    const payload = toDevicePayload(await reread(), Date.now());
    expect(payload.dim).toBe(0);
    expect(payload.demo).toBe(0);
    expect(payload.f.every((feed) => feed.st === undefined && feed.eta === undefined)).toBe(true);
  });
});
