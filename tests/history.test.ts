import { appendFile, chmod, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { HistoryPoint } from "@/lib/history";
import { applyCollectorWindows, toSnapshot } from "@/lib/quotas";
import { createDefaultStore } from "@/lib/seed";
import type { Store } from "@/lib/types";

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const T0 = 1_790_000_000_000;

describe("history", () => {
  let dir: string;
  let file: string;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "history-test-"));
    file = path.join(dir, "history.jsonl");
    process.env.STORE_DIR = dir;
    vi.resetModules();
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    delete process.env.STORE_DIR;
    await rm(dir, { recursive: true, force: true });
  });

  const load = () => import("../src/lib/history");
  const reading = (used: number, now: number, resetAt = T0 + 5 * HOUR): Store =>
    applyCollectorWindows(createDefaultStore(T0), "claude", { hour: { used, resetAt, code: "5H" } }, now);
  const idle = (now: number): Store =>
    applyCollectorWindows(createDefaultStore(T0), "claude", { hour: { used: 0, code: "5H", idle: true } }, now);
  const claude = (feed: Store["feeds"][number]) => feed.id === "claude";
  const lines = async () =>
    (await readFile(file, "utf8")).trim().split("\n").map((line) => JSON.parse(line) as HistoryPoint);
  const point = (t: number, p: number, extra: Partial<HistoryPoint> = {}): HistoryPoint =>
    ({ t, f: "claude", w: "hour", c: "5H", p, r: t + HOUR, ...extra });
  const write = (points: HistoryPoint[]) => writeFile(file, points.map((p) => `${JSON.stringify(p)}\n`).join(""));

  it("records at most one point per ten minutes while nothing changes", async () => {
    const { recordHistory } = await load();
    for (let i = 0; i <= 7; i += 1) await recordHistory(reading(10 + i, T0 + i * 3 * MIN), T0 + i * 3 * MIN, claude);
    expect((await lines()).map((p) => [p.t - T0, p.p])).toEqual([[0, 10], [12 * MIN, 14]]);
  });

  it("records only metered windows, and a level change at once", async () => {
    const { recordHistory } = await load();
    await recordHistory(reading(69, T0), T0);
    await recordHistory(reading(70.26, T0 + MIN), T0 + MIN, claude);
    const all = (await lines()).filter((p) => p.f === "claude");
    expect(all).toHaveLength(2);
    expect(all[1]).toMatchObject({ w: "hour", c: "5H", p: 70.3, l: "warn" });
    // Live feeds that never reported have no meter to record.
    expect((await lines()).every((p) => p.f === "claude")).toBe(true);
  });

  it("marks a reset at once, at the time the window was due", async () => {
    const { recordHistory, readHistory } = await load();
    const due = T0 + 4 * MIN;
    await recordHistory(reading(88, T0, due), T0, claude);
    const store = reading(1, T0 + 6 * MIN, due + 5 * HOUR);
    await recordHistory(store, T0 + 6 * MIN, claude);
    expect((await lines()).at(-1)).toMatchObject({ p: 1, x: due });
    const { feeds } = await readHistory(store, T0 + 6 * MIN, 1);
    expect(feeds).toHaveLength(1);
    expect(feeds[0]).toMatchObject({ id: "claude", color: "#36ff9a", unit: "%", group: "sub" });
    expect(feeds[0].windows).toEqual([
      { key: "hour", code: "5H", points: [[T0, 88], [T0 + 6 * MIN, 1]], resets: [due] },
    ]);
  });

  it("does not mistake a rolling window or a jittering reset time for a reset", async () => {
    const { recordHistory } = await load();
    for (let i = 0; i < 6; i += 1) {
      const now = T0 + i * 10 * MIN;
      await recordHistory(reading(40 + i, now, now + 5 * HOUR), now, claude);
    }
    expect((await lines()).some((p) => p.x !== undefined)).toBe(false);
  });

  it("marks an early reset and a session that ends as idle", async () => {
    const { recordHistory } = await load();
    await recordHistory(reading(60, T0, T0 + 2 * HOUR), T0, claude);
    await recordHistory(reading(0, T0 + MIN, T0 + 5 * HOUR), T0 + MIN, claude);
    await recordHistory(idle(T0 + 5 * HOUR + MIN), T0 + 5 * HOUR + MIN, claude);
    const all = await lines();
    expect(all[1].x).toBe(T0 + MIN);
    expect(all[2]).toMatchObject({ p: 0, i: 1, x: T0 + 5 * HOUR });
    expect(all[2].r).toBeUndefined();
  });

  it("never records demo mode", async () => {
    const { recordHistory } = await load();
    await recordHistory({ ...reading(50, T0), demo: true }, T0);
    expect(await readdir(dir)).toEqual([]);
  });

  it("skips a torn last line and appends cleanly after it", async () => {
    await writeFile(file, `${JSON.stringify(point(T0 - HOUR, 20))}\nnot json\n{"t":17900000,"f":"cla`);
    const { recordHistory, readHistory } = await load();
    const store = reading(30, T0);
    expect((await readHistory(store, T0, 1)).feeds[0].windows[0].points).toEqual([[T0 - HOUR, 20]]);
    await recordHistory(store, T0, claude);
    expect((await lines()).map((p) => p.p)).toEqual([20, 30]);
  });

  it("continues from the file after a restart", async () => {
    await (await load()).recordHistory(reading(30, T0), T0, claude);
    vi.resetModules();
    await (await load()).recordHistory(reading(31, T0 + 2 * MIN), T0 + 2 * MIN, claude);
    expect(await lines()).toHaveLength(1);
  });

  it("notices a file changed by something else", async () => {
    const { recordHistory, readHistory } = await load();
    const store = reading(30, T0);
    await recordHistory(store, T0, claude);
    await appendFile(file, `${JSON.stringify(point(T0 + MIN, 77))}\n`);
    expect((await readHistory(store, T0 + MIN, 1)).feeds[0].windows[0].points.at(-1)).toEqual([T0 + MIN, 77]);
  });

  it("serializes concurrent writers without losing or tearing a line", async () => {
    const { recordHistory } = await load();
    await Promise.all(
      Array.from({ length: 40 }, (_, i) => recordHistory(reading(i, T0 + i * 10 * MIN), T0 + i * 10 * MIN, claude)),
    );
    expect((await lines()).map((p) => p.p)).toEqual(Array.from({ length: 40 }, (_, i) => i));
  });

  it("compacts on the first write: retention, hourly peaks for old days, resets kept", async () => {
    const hour = Math.floor((T0 - 20 * DAY) / HOUR) * HOUR;
    await write([
      point(T0 - 91 * DAY, 5),
      point(hour, 10),
      point(hour + 10 * MIN, 42),
      point(hour + 20 * MIN, 3, { x: hour + 15 * MIN }),
      point(hour + 30 * MIN, 8),
      point(T0 - DAY, 11),
      point(T0 - DAY + 10 * MIN, 12),
    ]);
    const { recordHistory } = await load();
    await recordHistory(reading(50, T0), T0, claude);
    expect((await lines()).map((p) => p.p)).toEqual([42, 3, 11, 12, 50]);
    expect(await readdir(dir)).toEqual(["history.jsonl"]);
  });

  it("caps the number of points, oldest first out", async () => {
    const { thinHistory } = await load();
    const points = Array.from({ length: 100 }, (_, i) => point(T0 - (100 - i) * MIN, i));
    expect(thinHistory(points, T0, 30).map((p) => p.p)).toEqual(Array.from({ length: 30 }, (_, i) => 70 + i));
  });

  it("a write failure is swallowed, and recording resumes afterwards", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const { recordHistory } = await load();
    await chmod(dir, 0o500);
    await expect(recordHistory(reading(30, T0), T0, claude)).resolves.toBeUndefined();
    await recordHistory(reading(30, T0), T0, claude);
    expect(logged).toHaveBeenCalledTimes(1);
    await chmod(dir, 0o700);
    await recordHistory(reading(31, T0), T0, claude);
    expect((await lines()).map((p) => p.p)).toEqual([31]);
  });

  it("downsamples to 500 points with first, last, peak and trough kept", async () => {
    const { downsample } = await load();
    const points = Array.from({ length: 12_000 }, (_, i): [number, number] => [i, 50 + (i % 7)]);
    points[4321] = [4321, 99];
    points[8765] = [8765, 1];
    const out = downsample(points);
    expect(out.length).toBeLessThanOrEqual(500);
    expect(out[0]).toEqual(points[0]);
    expect(out.at(-1)).toEqual(points.at(-1));
    expect(out).toContainEqual([4321, 99]);
    expect(out).toContainEqual([8765, 1]);
    expect(out.every((p, i) => i === 0 || p[0] > out[i - 1][0])).toBe(true);
    expect(downsample(points.slice(0, 500))).toHaveLength(500);
  });

  it("leaves out feeds without points and disabled ones, unless asked for by id", async () => {
    const { recordHistory, readHistory } = await load();
    const store = reading(30, T0);
    await recordHistory(store, T0, claude);
    const off = { ...store, feeds: store.feeds.map((f) => (f.id === "claude" ? { ...f, enabled: false } : f)) };
    expect((await readHistory(off, T0, 1)).feeds).toEqual([]);
    expect((await readHistory(off, T0, 1, "claude")).feeds[0].windows).toHaveLength(1);
    expect((await readHistory(off, T0, 1, "codex")).feeds).toMatchObject([{ id: "codex", windows: [] }]);
  });

  it("builds a day of half-hour peaks for the sparkline", async () => {
    const now = Math.floor(T0 / (30 * MIN)) * 30 * MIN + 5 * MIN;
    await write([
      point(now - 25 * HOUR, 90),
      point(now - 2 * HOUR, 10),
      point(now - 2 * HOUR + 10 * MIN, 14),
      point(now - HOUR, 20, { c: "H" }),
      point(now - MIN, 33),
    ]);
    const { withSparks } = await load();
    const snapshot = toSnapshot(reading(33, now, now + HOUR), now);
    const feeds = await withSparks(snapshot.feeds, now);
    expect(feeds.find((f) => f.id === "claude")!.windows.hour.spark).toEqual([14, null, null, null, 33]);
    expect(feeds.find((f) => f.id === "codex")!.windows.hour).not.toHaveProperty("spark");
    expect(snapshot.device).not.toHaveProperty("spark");
  });

  describe("GET /api/history", () => {
    const get = async (query = "", headers: Record<string, string> = {}) => {
      const { GET } = await import("../src/app/api/history/route");
      return GET(new Request(`http://localhost/api/history${query}`, { headers }));
    };

    const as = (token: string) => ({ "x-quota-token": token });
    afterEach(() => {
      delete process.env.DEVICE_TOKEN;
      delete process.env.QUOTA_TOKEN;
    });

    it("validates days and feed", async () => {
      process.env.QUOTA_TOKEN = "admin";
      for (const days of ["0", "91", "1.5", "-1", "x", ""]) expect((await get(`?days=${days}`, as("admin"))).status, days).toBe(400);
      expect((await get("?feed=nope", as("admin"))).status).toBe(404);
      const body = (await (await get("?days=90&feed=claude", as("admin"))).json()) as { from: number; to: number };
      expect(body.to - body.from).toBe(90 * DAY);
    });

    it("takes the snapshot's token, but is closed without one", async () => {
      process.env.QUOTA_TOKEN = "admin";
      expect((await get()).status).toBe(401);
      process.env.DEVICE_TOKEN = "reader";
      expect((await get()).status).toBe(401);
      expect((await get("", as("reader"))).status).toBe(200);
      expect((await get("", as("admin"))).status).toBe(200);
    });

    it.skipIf(process.platform === "win32")("keeps the file private", async () => {
      const { recordHistory } = await load();
      await recordHistory(reading(10, T0), T0, claude);
      expect((await stat(file)).mode & 0o777).toBe(0o600);
    });
  });

  it("records an ingest", async () => {
    process.env.QUOTA_TOKEN = "t";
    try {
      const headers = { "content-type": "application/json", "x-quota-token": "t" };
      const config = await import("../src/app/api/config/route");
      const limits = { hour: 10, day: 100, week: 500 };
      await config.POST(new Request("http://localhost/api/config", {
        method: "POST", headers, body: JSON.stringify({ label: "Builds", limits }),
      }));
      const { POST } = await import("../src/app/api/ingest/route");
      await POST(new Request("http://localhost/api/ingest", {
        method: "POST", headers, body: JSON.stringify({ feedId: "builds", amount: 5 }),
      }));
      expect((await lines()).map((p) => [p.f, p.c, p.p])).toEqual([["builds", "H", 50], ["builds", "D", 5], ["builds", "W", 1]]);
    } finally {
      delete process.env.QUOTA_TOKEN;
    }
  });
});
