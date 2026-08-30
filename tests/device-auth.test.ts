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
