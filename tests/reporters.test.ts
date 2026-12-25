import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReporterView } from "@/lib/reporters";
import type { FeedSource, Store } from "@/lib/types";

const HOUR = 3_600_000;
const ADMIN = { "x-quota-token": "test-admin", "content-type": "application/json" };

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "reporters-"));
  vi.stubEnv("STORE_DIR", dir);
  vi.stubEnv("QUOTA_TOKEN", "test-admin");
  vi.stubEnv("ANTIGRAVITY_USAGE", "");
  vi.stubEnv("AGY_BIN", "/nonexistent/agy");
  // No credential of this computer may turn on another collector.
  for (const key of ["CLAUDE_USAGE", "CODEX_USAGE", "GROK_USAGE"]) vi.stubEnv(key, "");
  vi.stubGlobal("fetch", vi.fn(async () => {
    throw new Error("no network in this test");
  }));
  vi.resetModules();
});

afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  await rm(dir, { recursive: true, force: true });
});

const load = async () => ({
  readings: await import("@/app/api/readings/route"),
  reporters: await import("@/app/api/reporters/route"),
  retry: await import("@/app/api/reporters/retry/route"),
  run: await import("@/lib/collectors/run"),
  configured: await import("@/lib/collectors/configured"),
  agy: await import("@/lib/collectors/antigravity"),
  store: await import("@/lib/store"),
  quotas: await import("@/lib/quotas"),
});
type App = Awaited<ReturnType<typeof load>>;

async function add(app: App, name = "Office PC", extra: Record<string, unknown> = {}) {
  const res = await app.reporters.POST(
    new Request("http://localhost/api/reporters", { method: "POST", headers: ADMIN, body: JSON.stringify({ name, ...extra }) }),
  );
  return { status: res.status, ...((await res.json()) as { reporter: ReporterView; token: string; error?: string }) };
}

const reading = (now = Date.now(), over: Record<string, unknown> = {}) => ({
  source: "antigravity",
  measuredAt: now - 1000,
  windows: { hour: { used: 25, resetAt: now + 4 * HOUR, code: "5H" }, week: { used: 6, resetAt: now + 90 * HOUR } },
  ...over,
});
const report = (now = Date.now(), over: Record<string, unknown> = {}) => ({ v: 1, sentAt: now, readings: [reading(now)], ...over });

async function post(app: App, token: string | null, body: unknown, headers: Record<string, string> = {}) {
  const res = await app.readings.POST(
    new Request("http://localhost/api/readings", {
      method: "POST",
      headers: { "content-type": "application/json", ...(token ? { "x-reporter-token": token } : {}), ...headers },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );
  return { status: res.status, body: (await res.json()) as { error?: string; code?: string; ignored?: { source: string; reason: string }[] } };
}

const feedOf = async (app: App, id: FeedSource, now = Date.now()) => {
  const [store, configured] = [await app.store.readStore(), await app.configured.configuredSources()];
  return app.quotas.buildSnapshots(store, now, configured).feeds.find((f) => f.id === id)!;
};

describe("reporter tokens", () => {
  it("are shown once, stored only as a hash, and listed without it", async () => {
    const app = await load();
    const { status, reporter, token } = await add(app);
    expect(status).toBe(201);
    expect(token).toMatch(/^umr_[0-9a-f]{12}_[\w-]{43}$/);
    expect(reporter).toMatchObject({ name: "Office PC", state: "waiting", sources: ["antigravity", "antigravity-3p"] });

    const file = path.join(dir, "reporters.json");
    const saved = await readFile(file, "utf8");
    expect(saved).not.toContain(token.slice(17));
    if (process.platform !== "win32") expect((await stat(file)).mode & 0o777).toBe(0o600);

    const list = await (await app.reporters.GET(new Request("http://localhost/api/reporters", { headers: ADMIN }))).text();
    expect(list).toContain("Office PC");
    expect(list).not.toContain(token.slice(17));
    expect(list).not.toMatch(/tokenHash|[0-9a-f]{64}/);
  });

  it("open nothing but the readings route, which in turn takes nothing else", async () => {
    const app = await load();
    const { token } = await add(app);
    const configRoute = await import("@/app/api/config/route");
    const collectRoute = await import("@/app/api/collect/route");
    const ingestRoute = await import("@/app/api/ingest/route");
    for (const header of ["x-reporter-token", "x-quota-token"]) {
      const req = (method: string) =>
        new Request("http://localhost/api/x?id=1", { method, headers: { [header]: token, "content-type": "application/json" }, ...(method === "GET" ? {} : { body: "{}" }) });
      const answers = [
        app.reporters.GET(req("GET")),
        app.reporters.POST(req("POST")),
        app.reporters.DELETE(req("DELETE")),
        app.retry.POST(req("POST")),
        configRoute.GET(req("GET")),
        configRoute.PATCH(req("PATCH")),
        collectRoute.POST(req("POST")),
        ingestRoute.POST(req("POST")),
      ];
      expect((await Promise.all(answers)).map((r) => r.status)).toEqual(answers.map(() => 401));
    }
    // The admin token is no reporter, and neither is a token sent under the admin header.
    expect((await post(app, null, report(), { "x-quota-token": "test-admin" })).status).toBe(401);
    expect((await post(app, null, report(), { "x-quota-token": token })).status).toBe(401);
    expect((await post(app, null, report())).status).toBe(401);
    const forged = token.slice(0, -4) + (token.endsWith("AAAA") ? "BBBB" : "AAAA");
    expect((await post(app, forged, report())).status).toBe(401);
    expect((await post(app, token, report())).status).toBe(200);
  });

  it("may report only the sources they were given", async () => {
    const app = await load();
    const { token } = await add(app, "Partner only", { sources: ["antigravity-3p"] });
    expect(await post(app, token, report())).toMatchObject({ status: 403 });
    expect((await post(app, token, report(Date.now(), { readings: [reading(Date.now(), { source: "antigravity-3p" })] }))).status).toBe(200);
    expect((await feedOf(app, "antigravity")).configured).toBe(false);
  });

  it("stop working at once when revoked, and the feed leaves the roster", async () => {
    const app = await load();
    const { token, reporter } = await add(app);
    expect((await post(app, token, report())).status).toBe(200);
    expect(await feedOf(app, "antigravity")).toMatchObject({ configured: true, from: "Office PC" });
    const revoke = () => app.reporters.DELETE(new Request(`http://localhost/api/reporters?id=${reporter.id}`, { method: "DELETE", headers: ADMIN }));
    expect((await revoke()).status).toBe(200);
    expect((await post(app, token, report())).status).toBe(401);
    const feed = await feedOf(app, "antigravity");
    expect(feed.configured).toBe(false);
    expect(feed.from).toBeUndefined();
    expect((await revoke()).status).toBe(404);
  });

  it("need a sensible, unused name, and there is a limit to them", async () => {
    const app = await load();
    for (const name of ["", "   ", "x".repeat(33), "a\nb", "a‮b", 5]) expect((await add(app, name as string)).status, String(name)).toBe(400);
    expect((await add(app, "PC", { sources: ["claude"] })).status).toBe(400);
    expect((await add(app, "PC", { admin: true })).status).toBe(400);
    expect((await add(app, "PC")).status).toBe(201);
    expect(await add(app, "pc")).toMatchObject({ status: 400, error: expect.stringMatching(/already a reporter/) });
    for (let i = 1; i < 16; i += 1) expect((await add(app, `PC ${i}`)).status).toBe(201);
    expect((await add(app, "One more")).status).toBe(400);
  });

  it("are all refused, and the file is kept, when the list is damaged", async () => {
    const app = await load();
    const { token } = await add(app);
    await writeFile(path.join(dir, "reporters.json"), "{oops");
    expect((await post(app, token, report())).status).toBe(500);
    expect((await add(app, "Another")).status).toBe(500);
    expect(await readFile(path.join(dir, "reporters.json"), "utf8")).toBe("{oops");
    // The screens carry on.
    expect(await app.configured.configuredSources()).toEqual(new Set());
  });
});

describe("POST /api/readings", () => {
  it("shows, records and dates the reading like a collection does", async () => {
    const app = await load();
    const { token } = await add(app);
    expect((await feedOf(app, "antigravity")).configured).toBe(false);
    const now = Date.now();
    expect(await post(app, token, report(now))).toMatchObject({ status: 200, body: { ignored: [] } });
    const feed = await feedOf(app, "antigravity", now);
    expect(feed).toMatchObject({ configured: true, stale: false, from: "Office PC", worstPct: 25 });
    expect(feed.windows.hour).toMatchObject({ pct: 25, code: "5H", metered: true, resetAt: now + 4 * HOUR });
    expect(feed.windows.day.metered).toBe(false);
    expect(Math.abs((feed.checkedAt ?? 0) - (now - 1000))).toBeLessThan(2000);
    const history = (await readFile(path.join(dir, "history.jsonl"), "utf8")).trim().split("\n").map((line) => JSON.parse(line));
    expect(history).toMatchObject([{ f: "antigravity", w: "hour", p: 25 }, { f: "antigravity", w: "week", p: 6 }]);
    // Goes stale by the ordinary rule.
    expect((await feedOf(app, "antigravity", now + 9 * 60_000)).stale).toBe(false);
    expect((await feedOf(app, "antigravity", now + 11 * 60_000)).stale).toBe(true);
  });

  it("sends the webhook when a reported feed goes critical", async () => {
    const app = await load();
    vi.stubEnv("WEBHOOK_URL", "https://hooks.example.com/x");
    const hook = vi.fn<typeof fetch>(async () => new Response("ok"));
    vi.stubGlobal("fetch", hook);
    const { token } = await add(app);
    const now = Date.now();
    await post(app, token, report(now, { readings: [reading(now, { windows: { hour: { used: 95, resetAt: now + HOUR, code: "5H" } } })] }));
    expect(hook).toHaveBeenCalledTimes(1);
    expect(String(hook.mock.calls[0][1]?.body)).toMatch(/Antigravity Gemini at 95%/);
  });

  it("refuses a replay, an older report, and the same report sent twice at once", async () => {
    const app = await load();
    const { token } = await add(app);
    const now = Date.now();
    const both = await Promise.all([post(app, token, report(now)), post(app, token, report(now))]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await post(app, token, report(now))).toMatchObject({ status: 409, body: { code: "replay" } });
    expect((await post(app, token, report(now - 1))).status).toBe(409);
    expect((await post(app, token, report(now + 1))).status).toBe(200);
  });

  it("refuses a clock that is far off, and allows for one that is a little off", async () => {
    const app = await load();
    const { token } = await add(app);
    const now = Date.now();
    for (const off of [-6 * 60_000, 6 * 60_000]) {
      expect(await post(app, token, report(now + off))).toMatchObject({ status: 409, body: { code: "clock", serverTime: expect.any(Number) } });
    }
    // Four minutes slow: the reading is one second old, not four minutes.
    expect((await post(app, token, report(now - 4 * 60_000))).status).toBe(200);
    expect(Date.now() - (await feedOf(app, "antigravity")).checkedAt!).toBeLessThan(5_000);
  });

  it("refuses malformed reports whole", async () => {
    const app = await load();
    const now = Date.now();
    const win = (hour: unknown) => report(now, { readings: [reading(now, { windows: { hour } })] });
    const hour = { used: 25, resetAt: now + HOUR, code: "5H" };
    const bad: Record<string, unknown> = {
      "not JSON": "{",
      "an array": [],
      "a string": '"x"',
      "no version": { sentAt: now, readings: [reading(now)] },
      "another version": report(now, { v: 2 }),
      "an unknown field": report(now, { admin: true }),
      "no time": report(now, { sentAt: undefined }),
      "a text time": report(now, { sentAt: String(now) }),
      "nothing to say": report(now, { readings: [] }),
      "readings that are no list": report(now, { readings: {} }),
      "too many readings": report(now, { readings: [reading(now), reading(now), reading(now)] }),
      "a source twice": report(now, { readings: [reading(now), reading(now)] }),
      "an unknown source": report(now, { readings: [reading(now, { source: "nope" })] }),
      "a source not open to reporters": report(now, { readings: [reading(now, { source: "claude" })] }),
      "a prototype name": report(now, { readings: [reading(now, { source: "constructor" })] }),
      "a manual feed": report(now, { readings: [reading(now, { source: "manual" })] }),
      "an unknown problem": report(now, { problem: "<b>hi</b>" }),
      "a prototype problem": report(now, { readings: [], problem: "toString" }),
      "a reading from the future": report(now, { readings: [reading(now, { measuredAt: now + 1 })] }),
      "an old reading": report(now, { readings: [reading(now, { measuredAt: now - 11 * 60_000 })] }),
      "no windows": report(now, { readings: [reading(now, { windows: {} })] }),
      "a window it does not have": report(now, { readings: [reading(now, { windows: { day: { used: 1, resetAt: now + HOUR } } })] }),
      "over 100 percent": win({ ...hour, used: 100.1 }),
      "a negative percent": win({ ...hour, used: -1 }),
      "a text percent": win({ ...hour, used: "25" }),
      "no percent": win({ ...hour, used: null }),
      "another label": win({ ...hour, code: "BAL" }),
      "no label": win({ used: 25, resetAt: now + HOUR }),
      "no reset": win({ used: 25, code: "5H" }),
      "a reset long past": win({ ...hour, resetAt: now - HOUR }),
      "a reset past the window": win({ ...hour, resetAt: now + 6 * HOUR }),
      "a fractional reset": win({ ...hour, resetAt: now + 0.5 }),
      "an extra window field": win({ ...hour, idle: true }),
    };
    const { reporter } = await add(app);
    const { acceptReport } = await import("@/lib/reporters");
    for (const [name, body] of Object.entries(bad)) {
      if (typeof body === "string" && name === "not JSON") continue;
      const value: unknown = typeof body === "string" ? JSON.parse(body) : JSON.parse(JSON.stringify(body));
      await expect(acceptReport(reporter.id, value, now), name).rejects.toThrow();
    }
    // And through the route: bad JSON, a wrong shape and an oversized body.
    const { token } = await add(app, "Second");
    expect((await post(app, token, "{")).status).toBe(400);
    expect((await post(app, token, bad["over 100 percent"])).status).toBe(400);
    expect((await post(app, token, JSON.stringify({ ...report(now), pad: "x".repeat(9000) }))).status).toBe(413);
    expect((await app.store.readStore()).collectors).toBeUndefined();
    expect((await feedOf(app, "antigravity")).configured).toBe(false);
  });

  it("limits how often one reporter may call, without touching another", async () => {
    const app = await load();
    const [a, b] = [await add(app, "A"), await add(app, "B")];
    const now = Date.now();
    const statuses: number[] = [];
    for (let i = 0; i < 13; i += 1) statuses.push((await post(app, a.token, report(now + i))).status);
    expect(statuses).toEqual([...Array(12).fill(200), 429]);
    expect((await post(app, b.token, report(now))).status).toBe(200);
  });

  it("takes a problem without a reading, and explains it in our words", async () => {
    const app = await load();
    const { token } = await add(app);
    expect((await post(app, token, { v: 1, sentAt: Date.now(), readings: [], problem: "spent" })).status).toBe(200);
    const { reporters } = (await (await app.reporters.GET(new Request("http://localhost/api/reporters", { headers: ADMIN }))).json()) as { reporters: ReporterView[] };
    expect(reporters[0]).toMatchObject({ state: "problem", paused: true, title: "agy spent a model turn on /usage" });
    // Nothing was ever read, so there is no feed to show.
    expect((await feedOf(app, "antigravity")).configured).toBe(false);
  });

  it("leaves a feed that is switched off alone, and says so", async () => {
    const app = await load();
    const { token } = await add(app);
    await app.store.writeStore((s: Store) => ({ ...s, feeds: s.feeds.map((f) => (f.source === "antigravity" ? { ...f, enabled: false } : f)) }));
    expect((await post(app, token, report())).body.ignored).toEqual([{ source: "antigravity", reason: "off" }]);
    expect((await feedOf(app, "antigravity")).windows.hour.metered).toBe(false);
  });
});

describe("a reporter beside the server's own collector", () => {
  const zero = { input_tokens: 0, output_tokens: 0, thinking_tokens: 0, cache_read_tokens: 0, total_tokens: 0 };
  const agyRun = (left: number) => {
    const bucket = (id: string, window: string, ms: number) => ({ id, window, remaining_fraction: left, reset_time: new Date(Date.now() + ms).toISOString() });
    const groups = [{ name: "Gemini Models", buckets: [bucket("gemini-5h", "5h", 4 * HOUR), bucket("gemini-weekly", "weekly", 90 * HOUR)] }];
    return { stdout: JSON.stringify({ status: "SUCCESS", num_turns: 0, usage: zero, command: { name: "usage", data: { groups } } }), code: 0, signal: null, timedOut: false, overflow: false };
  };
  const statusOf = (app: App) => app.run.getCollectorStatus().providers.find((p) => p.id === "antigravity");

  it("stays healthy when this server skips or fails, and turns to an error when the reports stop", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const app = await load();
    const { token } = await add(app);
    await post(app, token, report());
    expect(statusOf(app)).toMatchObject({ state: "ok", detail: "From Office PC." });
    await app.run.maybeCollect({ force: true, wait: true });
    expect(statusOf(app)).toMatchObject({ state: "ok", detail: "From Office PC." });

    vi.stubEnv("ANTIGRAVITY_USAGE", "1");
    app.agy.setAgyForTests({ resolve: () => "/abs/agy", runner: async () => ({ ...agyRun(1), code: 1 }) });
    await app.run.maybeCollect({ force: true, wait: true });
    expect(statusOf(app)?.state).toBe("ok");
    expect(await feedOf(app, "antigravity")).toMatchObject({ worstPct: 25, from: "Office PC" });

    vi.setSystemTime(Date.now() + 11 * 60_000);
    await app.run.maybeCollect({ force: true, wait: true });
    expect(statusOf(app)).toMatchObject({ state: "error", detail: expect.stringMatching(/^Office PC has sent no reading since/) });
    expect((await feedOf(app, "antigravity")).stale).toBe(true);
    // Still alive, but agy is stuck there: that is the thing to fix.
    await post(app, token, { v: 1, sentAt: Date.now(), readings: [], problem: "signed_out" });
    await app.run.maybeCollect({ force: true, wait: true });
    expect(statusOf(app)).toMatchObject({
      code: "paused",
      title: "On Office PC, agy is signed out",
      detail: "Office PC: agy is signed out. Run agy in a terminal and sign in.",
    });
    expect((await app.store.readStore()).collectors?.health?.antigravity?.code).toBe("paused");

    // One good report clears the problem at once, and a poll without force notices the next silence.
    vi.setSystemTime(Date.now() + 1000);
    expect((await post(app, token, report())).status).toBe(200);
    expect(statusOf(app)).toMatchObject({ state: "ok", code: "ok", title: "Antigravity Gemini is working", fix: [] });
    expect((await app.store.readStore()).collectors?.health?.antigravity).toBeUndefined();
    vi.setSystemTime(Date.now() + 11 * 60_000);
    await app.run.maybeCollect({ wait: true });
    expect(statusOf(app)).toMatchObject({ code: "unknown", title: "Office PC has stopped reporting Antigravity Gemini" });
  });

  it("gives way to whichever reading is newer", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const app = await load();
    const { token } = await add(app);
    vi.stubEnv("ANTIGRAVITY_USAGE", "1");
    app.agy.setAgyForTests({ resolve: () => "/abs/agy", runner: async () => agyRun(0.4) });

    await post(app, token, report());
    vi.setSystemTime(Date.now() + 1000);
    await app.run.maybeCollect({ force: true, wait: true });
    const local = await feedOf(app, "antigravity");
    expect(Math.round(local.worstPct)).toBe(60);
    expect(local.from).toBeUndefined();

    // Measured before the local reading, delivered after it.
    const now = Date.now();
    const late = await post(app, token, report(now, { readings: [reading(now, { measuredAt: now - 5000 })] }));
    expect(late.body.ignored).toEqual([{ source: "antigravity", reason: "older" }]);
    expect(Math.round((await feedOf(app, "antigravity")).worstPct)).toBe(60);

    vi.setSystemTime(now + 5000);
    await post(app, token, report());
    expect(await feedOf(app, "antigravity")).toMatchObject({ worstPct: 25, from: "Office PC" });

    // A local run that began before a report and ended after it is the older one.
    vi.setSystemTime(Date.now() + 2 * 60_000);
    let finish = () => {};
    app.agy.setAgyForTests({ resolve: () => "/abs/agy", runner: () => new Promise((resolve) => (finish = () => resolve(agyRun(0.1)))) });
    const collecting = app.run.maybeCollect({ force: true, wait: true });
    await vi.waitFor(async () => expect((await app.agy.agyLocalStatus()).state).toBe("waiting"));
    await new Promise((resolve) => setTimeout(resolve, 20));
    vi.setSystemTime(Date.now() + 5000);
    await post(app, token, report());
    finish();
    await collecting;
    expect(await feedOf(app, "antigravity")).toMatchObject({ worstPct: 25, from: "Office PC" });
  });

  it("Try again starts a paused agy once", async () => {
    const app = await load();
    vi.stubEnv("ANTIGRAVITY_USAGE", "1");
    const runner = vi.fn(async () => ({ ...agyRun(1), code: 1 }));
    app.agy.setAgyForTests({ resolve: () => "/abs/agy", runner });
    await app.run.maybeCollect({ force: true, wait: true });
    await app.run.maybeCollect({ force: true, wait: true });
    expect(runner).toHaveBeenCalledTimes(1);
    const retry = () => app.retry.POST(new Request("http://localhost/api/reporters/retry", { method: "POST", headers: ADMIN, body: "{}" }));
    expect(await (await retry()).json()).toMatchObject({ local: { state: "problem", paused: true } });
    expect(runner).toHaveBeenCalledTimes(2);
    runner.mockImplementation(async () => agyRun(0.5));
    expect(await (await retry()).json()).toMatchObject({ local: { state: "ok", paused: false } });
  });
});
