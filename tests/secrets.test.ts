import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ENV_KEYS = ["OPENAI_ADMIN_KEY", "ZAI_API_KEY", "CURSOR_COOKIE"] as const;

describe("secrets", () => {
  let storeDir: string;
  const originalEnv = new Map<string, string | undefined>();

  beforeEach(async () => {
    storeDir = await mkdtemp(path.join(os.tmpdir(), "secrets-test-"));
    process.env.STORE_DIR = storeDir;
    for (const key of ENV_KEYS) {
      originalEnv.set(key, process.env[key]);
      delete process.env[key];
    }
    vi.resetModules();
  });

  afterEach(async () => {
    delete process.env.STORE_DIR;
    for (const [key, value] of originalEnv) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    originalEnv.clear();
    await rm(storeDir, { recursive: true, force: true });
  });

  function importSecrets() {
    return import("../src/lib/secrets");
  }

  it("returns an empty record when secrets.json does not exist", async () => {
    const { readSecrets } = await importSecrets();
    await expect(readSecrets()).resolves.toEqual({});
  });

  it("round-trips a written credential through the file in STORE_DIR", async () => {
    const { readSecrets, writeSecrets } = await importSecrets();
    await writeSecrets({ ZAI_API_KEY: "  zai-secret-value  " });
    const raw = await readFile(path.join(storeDir, "secrets.json"), "utf8");
    expect(JSON.parse(raw)).toEqual({ ZAI_API_KEY: "zai-secret-value" });
    await expect(readSecrets()).resolves.toEqual({ ZAI_API_KEY: "zai-secret-value" });
  });

  it("merges patches and deletes a key when the value is empty", async () => {
    const { readSecrets, writeSecrets } = await importSecrets();
    await writeSecrets({ ZAI_API_KEY: "one", CURSOR_COOKIE: "two" });
    await writeSecrets({ ZAI_API_KEY: "" });
    await expect(readSecrets()).resolves.toEqual({ CURSOR_COOKIE: "two" });
  });

  it("ignores names outside the allowlist on write and on read", async () => {
    const { readSecrets, writeSecrets, isSecretName } = await importSecrets();
    expect(isSecretName("QUOTA_TOKEN")).toBe(false);
    expect(isSecretName("ZAI_API_KEY")).toBe(true);
    await writeSecrets({ QUOTA_TOKEN: "nope", ZAI_API_KEY: "yes" });
    await expect(readSecrets()).resolves.toEqual({ ZAI_API_KEY: "yes" });

    await writeFile(
      path.join(storeDir, "secrets.json"),
      JSON.stringify({ QUOTA_TOKEN: "smuggled", CURSOR_COOKIE: "ok" }),
      "utf8",
    );
    await expect(readSecrets()).resolves.toEqual({ CURSOR_COOKIE: "ok" });
  });

  it("survives a corrupt secrets.json", async () => {
    await writeFile(path.join(storeDir, "secrets.json"), "{not json", "utf8");
    const { readSecrets } = await importSecrets();
    await expect(readSecrets()).resolves.toEqual({});
  });

  it("copies a damaged secrets.json aside before a save replaces it", async () => {
    const damaged = '{"ZAI_API_KEY":"zai-old","CURSOR_COOKIE":"cur';
    await writeFile(path.join(storeDir, "secrets.json"), damaged, "utf8");
    const { readSecrets, writeSecrets } = await importSecrets();
    await writeSecrets({ OPENAI_ADMIN_KEY: "new" });
    await expect(readSecrets()).resolves.toEqual({ OPENAI_ADMIN_KEY: "new" });
    const backups = (await readdir(storeDir)).filter((name) => name.startsWith("secrets.json.corrupt-"));
    expect(backups).toHaveLength(1);
    expect(await readFile(path.join(storeDir, backups[0]), "utf8")).toBe(damaged);
  });

  it("refuses to save when secrets.json exists but cannot be read, and keeps the other keys", async () => {
    const file = path.join(storeDir, "secrets.json");
    await (await importSecrets()).writeSecrets({ ZAI_API_KEY: "one", CURSOR_COOKIE: "two" });
    const saved = await readFile(file, "utf8");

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
      const { readSecrets, writeSecrets } = await importSecrets();
      await expect(writeSecrets({ OPENAI_ADMIN_KEY: "new" })).rejects.toThrow("resource busy");
      expect(await readFile(file, "utf8")).toBe(saved);

      failing = false;
      await writeSecrets({ OPENAI_ADMIN_KEY: "new" });
      await expect(readSecrets()).resolves.toEqual({
        ZAI_API_KEY: "one", CURSOR_COOKIE: "two", OPENAI_ADMIN_KEY: "new",
      });
    } finally {
      vi.doUnmock("node:fs/promises");
    }
  });

  it("masks values down to a four-character tail", async () => {
    const { maskSecret } = await importSecrets();
    expect(maskSecret("sk-kimi-abcd1234")).toBe("····1234");
    expect(maskSecret("abcd")).toBe("····");
    expect(maskSecret("")).toBe("");
    expect(maskSecret("sk-kimi-abcd1234")).not.toContain("kimi");
  });

  it("resolves credentials from env first, then the file", async () => {
    const { credential, writeSecrets } = await importSecrets();
    await writeSecrets({ ZAI_API_KEY: "from-file" });
    await expect(credential("ZAI_API_KEY")).resolves.toBe("from-file");
    process.env.ZAI_API_KEY = "from-env";
    await expect(credential("ZAI_API_KEY")).resolves.toBe("from-env");
    await expect(credential("OPENAI_ADMIN_KEY")).resolves.toBeUndefined();
  });

  it("normalizes CLAUDE_USAGE to the literal flag the collector honors", async () => {
    const { readSecrets, writeSecrets } = await importSecrets();
    for (const truthy of ["1", "true", "YES", " on "]) {
      await writeSecrets({ CLAUDE_USAGE: truthy });
      await expect(readSecrets()).resolves.toEqual({ CLAUDE_USAGE: "1" });
    }
    // Anything else turns the flag off rather than storing a dead value.
    await writeSecrets({ CLAUDE_USAGE: "definitely" });
    await expect(readSecrets()).resolves.toEqual({});
  });

  it("only reports CLAUDE_USAGE as set when the resolved value is a truthy flag", async () => {
    const { secretStatuses } = await importSecrets();
    const originalFlag = process.env.CLAUDE_USAGE;
    try {
      process.env.CLAUDE_USAGE = "maybe";
      expect((await secretStatuses()).CLAUDE_USAGE.set).toBe(false);
      process.env.CLAUDE_USAGE = "yes"; // same normalization as writeSecrets / credential
      expect((await secretStatuses()).CLAUDE_USAGE.set).toBe(true);
      process.env.CLAUDE_USAGE = "1";
      expect((await secretStatuses()).CLAUDE_USAGE.set).toBe(true);
    } finally {
      if (originalFlag === undefined) delete process.env.CLAUDE_USAGE;
      else process.env.CLAUDE_USAGE = originalFlag;
    }
  });

  it("credential normalizes env flag values the same way writeSecrets does", async () => {
    const { credential } = await importSecrets();
    const originalFlag = process.env.CLAUDE_USAGE;
    try {
      process.env.CLAUDE_USAGE = "YES";
      await expect(credential("CLAUDE_USAGE")).resolves.toBe("1");
      process.env.CLAUDE_USAGE = "nope";
      await expect(credential("CLAUDE_USAGE")).resolves.toBeUndefined();
    } finally {
      if (originalFlag === undefined) delete process.env.CLAUDE_USAGE;
      else process.env.CLAUDE_USAGE = originalFlag;
    }
  });

  it("serializes concurrent writeSecrets so patches are not lost", async () => {
    const { readSecrets, writeSecrets } = await importSecrets();
    await Promise.all([
      writeSecrets({ ZAI_API_KEY: "zai-one" }),
      writeSecrets({ CURSOR_COOKIE: "cursor-two" }),
    ]);
    await expect(readSecrets()).resolves.toEqual({
      ZAI_API_KEY: "zai-one",
      CURSOR_COOKIE: "cursor-two",
    });
  });

  it("reports masked status per field and never the raw value", async () => {
    const { secretStatuses, writeSecrets } = await importSecrets();
    await writeSecrets({ CURSOR_COOKIE: "user_ABC::jwt-tail" });
    process.env.OPENAI_ADMIN_KEY = "sk-admin-9999";

    const status = await secretStatuses();
    expect(status.CURSOR_COOKIE).toEqual({ set: true, hint: "····tail", source: "file" });
    expect(status.OPENAI_ADMIN_KEY).toEqual({ set: true, hint: "····9999", source: "env" });
    expect(status.ZAI_API_KEY).toEqual({ set: false, hint: "", source: "none" });
    expect(JSON.stringify(status)).not.toContain("jwt-tail");
    expect(JSON.stringify(status)).not.toContain("sk-admin");
  });
});
