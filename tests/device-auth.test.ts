import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../src/lib/collectors/run", () => ({
  maybeCollect: vi.fn(async () => {}),
  getCollectorStatus: vi.fn(() => ({ lastAt: 0, staleAfterMs: 60000, providers: [] })),
}));

const DEVICE_URL = "http://localhost/api/device";

describe("DEVICE_TOKEN read guard", () => {
  let storeDir: string;
  const original = { device: process.env.DEVICE_TOKEN, quota: process.env.QUOTA_TOKEN };

  beforeEach(async () => {
    storeDir = await mkdtemp(path.join(os.tmpdir(), "device-auth-test-"));
    process.env.STORE_DIR = storeDir;
    delete process.env.DEVICE_TOKEN;
    delete process.env.QUOTA_TOKEN;
    vi.resetModules();
  });

  afterEach(async () => {
    delete process.env.STORE_DIR;
    for (const [env, value] of [
      ["DEVICE_TOKEN", original.device],
      ["QUOTA_TOKEN", original.quota],
    ] as const) {
      if (value === undefined) delete process.env[env];
      else process.env[env] = value;
    }
    await rm(storeDir, { recursive: true, force: true });
  });

  const importDevice = () => import("../src/app/api/device/route");
  const importSnapshot = () => import("../src/app/api/snapshot/route");

  const get = (url: string, token?: string) =>
    new Request(url, { headers: token ? { "x-quota-token": token } : {} });

  it("leaves the device GET open when DEVICE_TOKEN is unset", async () => {
    const { GET } = await importDevice();
    const res = await GET(get(DEVICE_URL));
    expect(res.status).toBe(200);
  });

  it("rejects a device GET without the token when DEVICE_TOKEN is set", async () => {
    process.env.DEVICE_TOKEN = "shh";
    const { GET } = await importDevice();
    expect((await GET(get(DEVICE_URL))).status).toBe(401);
    expect((await GET(get(DEVICE_URL, "wrong"))).status).toBe(401);
  });

  it("accepts the device token via header only — ?token= no longer works", async () => {
    process.env.DEVICE_TOKEN = "shh";
    const { GET } = await importDevice();
    expect((await GET(get(DEVICE_URL, "shh"))).status).toBe(200);
    // Query-string credentials leak into logs and Referer headers; the old
    // fallback is gone on purpose.
    expect((await GET(get(`${DEVICE_URL}?token=shh`))).status).toBe(401);
  });

  it("also accepts the admin QUOTA_TOKEN so one-token setups keep working", async () => {
    process.env.DEVICE_TOKEN = "device";
    process.env.QUOTA_TOKEN = "admin";
    const { GET } = await importDevice();
    expect((await GET(get(DEVICE_URL, "admin"))).status).toBe(200);
    expect((await GET(get(DEVICE_URL, "device"))).status).toBe(200);
  });

  it("keeps private diagnostics closed on a LAN with open displays", async () => {
    const { GET } = await importSnapshot();
    const collect = await import("../src/app/api/collect/route");
    const request = get("http://localhost/api/snapshot");
    expect((await GET(request)).status).toBe(401);
    expect((await collect.GET(request)).status).toBe(401);
    process.env.QUOTA_TOKEN = "admin";
    expect((await GET(get(request.url, "admin"))).status).toBe(200);
  });

  it("guards the snapshot GET the same way", async () => {
    process.env.DEVICE_TOKEN = "shh";
    const { GET } = await importSnapshot();
    expect((await GET(get("http://localhost/api/snapshot"))).status).toBe(401);
    expect((await GET(get("http://localhost/api/snapshot", "shh"))).status).toBe(200);
  });

  it("does not gate reads behind QUOTA_TOKEN alone (mutations-only token)", async () => {
    process.env.QUOTA_TOKEN = "admin";
    const { GET } = await importDevice();
    expect((await GET(get(DEVICE_URL))).status).toBe(200);
  });
});

describe("the clock fields on /api/device", () => {
  let storeDir: string;
  const originalToken = process.env.DEVICE_TOKEN;

  beforeEach(async () => {
    storeDir = await mkdtemp(path.join(os.tmpdir(), "device-clock-test-"));
    process.env.STORE_DIR = storeDir;
    delete process.env.DEVICE_TOKEN;
    vi.resetModules();
  });

  afterEach(async () => {
    delete process.env.STORE_DIR;
    if (originalToken === undefined) delete process.env.DEVICE_TOKEN;
    else process.env.DEVICE_TOKEN = originalToken;
    await rm(storeDir, { recursive: true, force: true });
  });

  it("sends the showreel origin `do` with `e`, and neither to legacy screens", async () => {
    const { writeStore } = await import("../src/lib/store");
    const origin = Date.now() - 1234.5;
    await writeStore((s) => ({ ...s, demo: true, demoMode: "showreel", demoOrigin: origin }));
    const { GET } = await import("../src/app/api/device/route");
    const res = await GET(new Request(DEVICE_URL, { headers: { "X-Screen-Clock": "1" } }));
    expect(res.headers.get("vary")).toBe("X-Screen-Clock");
    const screen = await res.json();
    expect(screen.demo).toBe(1);
    expect(screen.do).toBe(Math.floor(origin)); // the stored origin, in whole ms: the board reads it as int64
    expect(Number.isInteger(screen.e)).toBe(true);
    expect(screen.e).toBeGreaterThan(screen.do);
    const legacy = await (await GET(new Request(DEVICE_URL))).json();
    expect(legacy.demo).toBe(1);
    expect(legacy).not.toHaveProperty("do");
    expect(legacy).not.toHaveProperty("e");
  });

  it("sends `e` only to screens that ask, so old firmware's signature holds still between polls", async () => {
    const { GET } = await import("../src/app/api/device/route");
    const legacy = await (await GET(new Request(DEVICE_URL))).json();
    expect(legacy).not.toHaveProperty("e");
    expect(legacy).not.toHaveProperty("do");
    expect(legacy.t).toEqual(expect.any(String)); // the clock string old firmware strips itself
    const screen = await (await GET(new Request(DEVICE_URL, { headers: { "X-Screen-Clock": "1" } }))).json();
    expect(screen.e).toEqual(expect.any(Number));
    // Anything else is not an opt-in.
    const other = await (await GET(new Request(DEVICE_URL, { headers: { "X-Screen-Clock": "yes" } }))).json();
    expect(other).not.toHaveProperty("e");
  });
});

describe("withoutClock", () => {
  it("drops `e` and `do` and nothing else", async () => {
    const { withoutClock } = await import("../src/lib/quotas");
    const payload = { i: 8000, t: "12:00:00", e: 1, do: 2, hdr: "X", a: 0, f: [], dim: 0 as const, demo: 1 as const };
    expect(withoutClock(payload)).toEqual({ i: 8000, t: "12:00:00", hdr: "X", a: 0, f: [], dim: 0, demo: 1 });
    expect(payload.e).toBe(1); // the caller's payload is untouched
  });
});
