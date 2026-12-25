import { it, expect, vi } from "vitest";
import { createDefaultStore, migrateStore } from "@/lib/seed";
import { createBackup, restoreBackup } from "@/lib/backup";
import { applyCollectorWindows, toSnapshot } from "@/lib/quotas";
import { heartbeatUrl, startHeartbeat } from "@/lib/heartbeat";

const now = Date.UTC(2026, 11, 25);
it("preserves provider identity across restore, migration and export", () => {
  const store = createDefaultStore(now);
  const backup = createBackup(store, now);
  backup.feeds.find((f) => f.source === "codex")!.id = "codex-2";
  const restored = restoreBackup(store, backup, now).store;
  const restarted = migrateStore(JSON.parse(JSON.stringify(restored)), now);
  expect(restarted.feeds.filter((f) => f.source === "codex").map((f) => f.id)).toEqual(["codex-2"]);
  const duplicate = store.feeds.find((f) => f.source === "codex")!;
  const repaired = migrateStore({ ...restarted, feeds: [...restarted.feeds, duplicate] }, now);
  expect(repaired.feeds).toEqual(restarted.feeds);
  expect(restoreBackup(restarted, createBackup(restarted, now), now).changes).toEqual([]);
});

it("preserves prepaid dollars across reference changes and late results", () => {
  const patch = { week: { used: 15, balance: 5, code: "BAL" } };
  const store = applyCollectorWindows(createDefaultStore(now), "openrouter", patch, now);
  const backup = createBackup(store, now);
  backup.feeds.find((f) => f.source === "openrouter")!.limits.week = 100;
  const restored = restoreBackup(store, backup, now).store;
  expect(restored.state.openrouter.samples?.week).toBeUndefined();
  for (const s of [restored, applyCollectorWindows(restored, "openrouter", patch, now)]) {
    expect(toSnapshot(s, now).feeds.find((f) => f.id === "openrouter")!.windows.week.remaining).toBe(5);
  }
});

it("keeps decimal limits and never invents a reset on the wire", () => {
  const store = applyCollectorWindows(createDefaultStore(now), "codex", { hour: { used: 0.25, code: "5H" } }, now);
  store.feeds.find((f) => f.id === "codex")!.limits.hour = 0.5;
  const snap = toSnapshot(store, now, new Set(["codex"]));
  const w = snap.device.f.find((f) => f.id === "codex")!.w[0];
  expect(w.p).toBe(50);
  expect(w.r).toBeUndefined();
});

it("polls only this machine without active displays, even if registered twice", async () => {
  expect(() => heartbeatUrl("https://example.com")).toThrow();
  const origin = "http://127.0.0.1:43127";
  const fetcher = vi.fn(async () => new Response("{}"));
  vi.useFakeTimers();
  vi.stubGlobal("fetch", fetcher);
  try {
    startHeartbeat(origin);
    startHeartbeat(origin);
    await vi.advanceTimersByTimeAsync(121_000);
    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(fetcher).toHaveBeenCalledWith(origin + "/api/health", expect.objectContaining({ redirect: "error" }));
  } finally {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    Reflect.deleteProperty(globalThis, Symbol.for("usage-monitor.heartbeat"));
  }
});

it("keeps the newest readings at the full history cap", async () => {
  const { thinHistory, HISTORY_MAX_POINTS } = await import("@/lib/history");
  const points = Array.from({ length: HISTORY_MAX_POINTS + 1 }, (_, offset) => ({
    t: now - offset * 1000, f: "codex", w: "hour" as const, c: "5H", p: 40,
  }));
  const kept = thinHistory(points, now);
  expect(kept).toHaveLength(HISTORY_MAX_POINTS);
  expect(kept[0]).toBe(points[HISTORY_MAX_POINTS - 1]);
  expect(kept.at(-1)).toBe(points[0]);
});

it("replays a steady burn against the observed exhaustion and withdraws a stalled estimate", async () => {
  const { projectFullAt } = await import("@/lib/quota-core");
  const step = 10 * 60_000;
  const readings = Array.from({ length: 11 }, (_, i) => ({ t: now + i * step, used: i * 10 }));
  const actual = readings[10].t;
  for (let i = 2; i < 10; i++) {
    const estimate = projectFullAt(readings.slice(0, i + 1), 100, actual + step, readings[i].t);
    expect(estimate).toBe(actual);
  }
  const stalled = readings.slice(5).map((sample) => ({ ...sample, used: 50 }));
  expect(projectFullAt(stalled, 100, actual + step, actual)).toBeNull();
});
