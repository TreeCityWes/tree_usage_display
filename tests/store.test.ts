import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Store } from "@/lib/types";

describe("store", () => {
  let storeDir: string;

  beforeEach(async () => {
    storeDir = await mkdtemp(path.join(os.tmpdir(), "store-test-"));
    process.env.STORE_DIR = storeDir;
    vi.resetModules();
  });

  afterEach(async () => {
    delete process.env.STORE_DIR;
    await rm(storeDir, { recursive: true, force: true });
  });

  function importStore() {
    return import("../src/lib/store");
  }

  it("applies all mutations from concurrent writeStore calls", async () => {
    const { readStore, writeStore } = await importStore();
    const tasks = Array.from({ length: 50 }, () =>
      writeStore((store) => ({
        ...store,
        pollIntervalMs: store.pollIntervalMs + 1,
      })),
    );
    const results = await Promise.all(tasks);
    expect(results).toHaveLength(50);
    expect(new Set(results.map((store) => store.pollIntervalMs))).toHaveLength(50);
    const final = await readStore();
    expect(final.pollIntervalMs).toBe(8000 + 50);
  });

  it("persists mutations to the JSON file on disk", async () => {
    const { writeStore } = await importStore();
    await writeStore((store: Store) => ({ ...store, autoFocus: false }));
    const raw = await readFile(path.join(storeDir, "store.json"), "utf8");
    const parsed = JSON.parse(raw) as Store;
    expect(parsed.autoFocus).toBe(false);
    expect(parsed.feeds.length).toBeGreaterThan(0);
  });

  it("returns the seeded default store when disk JSON is corrupt", async () => {
    await mkdir(storeDir, { recursive: true });
    await writeFile(path.join(storeDir, "store.json"), "{corrupt json", "utf8");
    const { readStore } = await importStore();
    const store = await readStore();
    expect(Array.isArray(store.feeds)).toBe(true);
    expect(store.feeds.length).toBe(5);
    expect(store.simulate).toBe(false);
    expect(store.pollIntervalMs).toBe(8000);
  });
});
