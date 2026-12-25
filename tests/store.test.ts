import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_FEEDS } from "@/lib/seed";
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

  it("discards a failed rename before retrying an additive write", async () => {
    const fs = await import("node:fs/promises");
    const rename = vi.fn(fs.rename);
    vi.doMock("node:fs/promises", () => ({ ...fs, rename }));
    try {
      const { readStore, writeStore, storageHealth } = await importStore();
      const before = await readStore();
      const add = (store: Store) => {
        store.title = (store.title ?? "") + "x";
        return store;
      };
      rename.mockRejectedValueOnce(new Error("rename refused"));
      await expect(writeStore(add)).rejects.toThrow("rename refused");
      expect(storageHealth().saveFailed).toBe(true);
      expect((await readStore()).title).toBe(before.title);
      await writeStore(add);
      expect(storageHealth().saveFailed).toBe(false);
      const disk = JSON.parse(await readFile(path.join(storeDir, "store.json"), "utf8"));
      expect(disk.title).toBe((before.title ?? "") + "x");
    } finally {
      vi.doUnmock("node:fs/promises");
    }
  });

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

  it("does not publish or replay rejected writes and retries initialization", async () => {
    const tmp = path.join(storeDir, "store.json.tmp");
    const { readStore, writeStore } = await importStore();
    await mkdir(tmp);
    await expect(readStore()).rejects.toThrow();
    await expect(readStore()).rejects.toThrow();
    await rm(tmp, { recursive: true });
    const original = await readStore();
    await mkdir(tmp);
    await expect(writeStore((s) => ({ ...s, title: "rejected" }))).rejects.toThrow();
    expect((await readStore()).title).toBe(original.title);
    await rm(tmp, { recursive: true });
    await writeStore((s) => ({ ...s, demo: true }));
    expect(JSON.parse(await readFile(path.join(storeDir, "store.json"), "utf8")).title).toBe(original.title);
  });

  it("persists mutations to the JSON file on disk", async () => {
    const { writeStore } = await importStore();
    await writeStore((store: Store) => ({ ...store, title: "PERSISTED" }));
    const raw = await readFile(path.join(storeDir, "store.json"), "utf8");
    const parsed = JSON.parse(raw) as Store;
    expect(parsed.title).toBe("PERSISTED");
    expect(parsed.feeds.length).toBeGreaterThan(0);
  });

  it("returns the seeded default store when disk JSON is corrupt", async () => {
    await mkdir(storeDir, { recursive: true });
    await writeFile(path.join(storeDir, "store.json"), "{corrupt json", "utf8");
    const { readStore } = await importStore();
    const store = await readStore();
    expect(Array.isArray(store.feeds)).toBe(true);
    expect(store.feeds.length).toBe(DEFAULT_FEEDS.length);
    expect(store.simulate).toBe(false);
    expect(store.pollIntervalMs).toBe(8000);
  });

  it("backs up an unparseable store.json before replacing it with defaults", async () => {
    await mkdir(storeDir, { recursive: true });
    await writeFile(path.join(storeDir, "store.json"), "{corrupt json", "utf8");
    const { readStore } = await importStore();
    await readStore();
    const { readdir } = await import("node:fs/promises");
    const backups = (await readdir(storeDir)).filter((name) =>
      name.startsWith("store.json.corrupt-"),
    );
    expect(backups).toHaveLength(1);
    // The original bytes survive for hand recovery.
    expect(await readFile(path.join(storeDir, backups[0]), "utf8")).toBe("{corrupt json");
  });

  it("treats parseable-but-wrong-shape JSON as corrupt: backup plus defaults", async () => {
    await mkdir(storeDir, { recursive: true });
    // feeds present but not objects-with-ids — the shape check must catch it.
    const bogus = JSON.stringify({ feeds: ["not-a-feed", 42] });
    await writeFile(path.join(storeDir, "store.json"), bogus, "utf8");
    const { readStore } = await importStore();
    const store = await readStore();
    expect(store.feeds.length).toBe(DEFAULT_FEEDS.length);
    const { readdir } = await import("node:fs/promises");
    const backups = (await readdir(storeDir)).filter((name) =>
      name.startsWith("store.json.corrupt-"),
    );
    expect(backups).toHaveLength(1);
    expect(await readFile(path.join(storeDir, backups[0]), "utf8")).toBe(bogus);
  });

  it("fails instead of resetting to defaults when store.json exists but cannot be read, then recovers", async () => {
    const file = path.join(storeDir, "store.json");
    const { writeStore } = await importStore();
    await writeStore((store: Store) => ({ ...store, title: "MINE" }));
    const saved = await readFile(file, "utf8");

    // A fresh server process whose reads of store.json fail.
    vi.resetModules();
    let failing = true;
    vi.doMock("node:fs/promises", async (importOriginal) => {
      const real = await importOriginal<typeof import("node:fs/promises")>();
      const flaky = (async (...args: Parameters<typeof real.readFile>) => {
        if (failing) throw Object.assign(new Error("resource busy"), { code: "EBUSY" });
        return real.readFile(...args);
      }) as typeof real.readFile;
      return { ...real, default: { ...real, readFile: flaky }, readFile: flaky };
    });
    try {
      const restarted = await importStore();
      await expect(restarted.readStore()).rejects.toThrow("resource busy");
      await expect(restarted.writeStore((store) => store)).rejects.toThrow("resource busy");
      expect(await readFile(file, "utf8")).toBe(saved);

      failing = false;
      expect((await restarted.readStore()).title).toBe("MINE");
    } finally {
      vi.doUnmock("node:fs/promises");
    }
  });

  it("does not write a backup on the normal first boot (no file yet)", async () => {
    const { readStore } = await importStore();
    await readStore();
    const { readdir } = await import("node:fs/promises");
    const backups = (await readdir(storeDir)).filter((name) =>
      name.startsWith("store.json.corrupt-"),
    );
    expect(backups).toHaveLength(0);
  });
});
