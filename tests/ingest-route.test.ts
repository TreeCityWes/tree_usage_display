import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const INGEST_URL = "http://localhost/api/ingest";

describe("/api/ingest", () => {
  let storeDir: string;
  const originalToken = process.env.QUOTA_TOKEN;

  beforeEach(async () => {
    storeDir = await mkdtemp(path.join(os.tmpdir(), "ingest-test-"));
    process.env.STORE_DIR = storeDir;
    process.env.QUOTA_TOKEN = "test-admin";
    vi.resetModules();
  });

  afterEach(async () => {
    delete process.env.STORE_DIR;
    if (originalToken === undefined) delete process.env.QUOTA_TOKEN;
    else process.env.QUOTA_TOKEN = originalToken;
    await rm(storeDir, { recursive: true, force: true });
  });

  const AUTH = { "x-quota-token": "test-admin" };

  function post(body: unknown) {
    return new Request(INGEST_URL, {
      method: "POST",
      headers: { "content-type": "application/json", ...AUTH },
      body: JSON.stringify(body),
    });
  }

  it("rejects collector feeds with 400 and leaves their state untouched", async () => {
    const { POST } = await import("../src/app/api/ingest/route");
    const { readStore } = await import("../src/lib/store");
    const before = (await readStore()).state.claude?.windows.hour.used ?? 0;

    const res = await POST(post({ feedId: "claude", amount: 10 }));
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error?: string };
    expect(body.error).toMatch(/manual/i);

    const after = (await readStore()).state.claude?.windows.hour.used ?? 0;
    expect(after).toBe(before);
  });

  it("accepts a manual feed and accrues usage", async () => {
    const { POST: create } = await import("../src/app/api/config/route");
    await create(
      new Request("http://localhost/api/config", {
        method: "POST",
        headers: { "content-type": "application/json", ...AUTH },
        body: JSON.stringify({
          label: "Build Minutes",
          short: "BUILD",
          unit: "min",
          limits: { hour: 10, day: 100, week: 500 },
        }),
      }),
    );

    const { POST } = await import("../src/app/api/ingest/route");
    const res = await POST(post({ feedId: "build-minutes", amount: 3 }));
    expect(res.status).toBe(200);

    const { readStore } = await import("../src/lib/store");
    expect((await readStore()).state["build-minutes"].windows.hour.used).toBe(3);
  });

  it("returns 404 for an unknown feed id", async () => {
    const { POST } = await import("../src/app/api/ingest/route");
    expect((await POST(post({ feedId: "nope", amount: 1 }))).status).toBe(404);
  });
});
