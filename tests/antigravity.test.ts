import { EventEmitter } from "node:events";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AGY_ARGS,
  AgyNotStarted,
  type AgyRun,
  agyCwd,
  agyEnv,
  agyLocalStatus,
  collectAntigravity,
  collectAntigravityPartner,
  isTrustedEnvelope,
  parseAgyUsage,
  resolveAgy,
  resumeAgy,
  runAgyWith,
  setAgyForTests,
  spentQuota,
} from "@/lib/collectors/antigravity";
import { configuredSources } from "@/lib/collectors/configured";
import { applyCollectorWindows, toDevicePayload, windowMs } from "@/lib/quotas";
import { DEFAULT_FEEDS } from "@/lib/seed";
import type { Store } from "@/lib/types";

const ZERO_USAGE = { input_tokens: 0, output_tokens: 0, thinking_tokens: 0, cache_read_tokens: 0, total_tokens: 0 };

/** Shape of `agy -p /usage --output-format json` (agy 1.5.13), with ids and text trimmed. */
function envelope(groups: unknown[], extra: Record<string, unknown> = {}) {
  return {
    status: "SUCCESS",
    num_turns: 0,
    duration_seconds: 0.4,
    usage: { ...ZERO_USAGE },
    response: "usage summary",
    command: { name: "usage", data: { description: "Usage", groups } },
    ...extra,
  };
}

const GROUPS = [
  {
    name: "Gemini Models",
    description: "",
    buckets: [
      { id: "gemini-weekly", name: "Weekly Limit Remaining", window: "weekly", remaining_fraction: 0.94, reset_time: "2026-11-28T08:43:13Z" },
      { id: "gemini-5h", name: "Five Hour Limit Remaining", window: "5h", remaining_fraction: 0.75, reset_time: "2026-11-21T18:43:13Z" },
    ],
  },
  {
    name: "Claude and GPT models",
    description: "",
    buckets: [
      { id: "3p-weekly", name: "Weekly Limit Remaining", window: "weekly", remaining_fraction: 1, reset_time: "2026-11-28T14:16:42Z" },
      // Protobuf JSON drops zero values: no fraction means none left.
      { id: "3p-5h", name: "Five Hour Limit Remaining", window: "5h", reset_time: "2026-11-21T19:16:42Z" },
    ],
  },
  {
    name: "Gemini 4 Argon",
    description: "",
    buckets: [
      { id: "gemini-argon-wtu-weekly", name: "Gemini 4 Argon Weekly Limit", window: "weekly", remaining_fraction: 0.1, reset_time: "2026-11-28T14:16:42Z" },
    ],
  },
];

const ok = (stdout: string): AgyRun => ({ stdout, code: 0, signal: null, timedOut: false, overflow: false });
const good = () => ok(JSON.stringify(envelope(GROUPS)));

describe("parseAgyUsage", () => {
  it("maps the Gemini and partner pools to 5H and weekly windows with resets", () => {
    const usage = parseAgyUsage(envelope(GROUPS))!;
    expect(usage.gemini.hour).toEqual({ used: 25, resetAt: Date.parse("2026-11-21T18:43:13Z"), code: "5H" });
    expect(usage.gemini.week?.used).toBeCloseTo(6, 9);
    expect(usage.gemini.week?.resetAt).toBe(Date.parse("2026-11-28T08:43:13Z"));
    expect(usage.partner.week?.used).toBe(0);
    expect(usage.partner.hour).toMatchObject({ used: 100, code: "5H" });
    expect(usage.gemini.day).toBeUndefined();
  });

  it("lets the pool bucket ids win wherever they appear, so a scoped cap never takes a pool's place", () => {
    const scopedFirst = [
      { name: "Gemini Models", buckets: [{ id: "gemini-flash-weekly", window: "weekly", remaining_fraction: 0.01, reset_time: "2026-11-28T00:00:00Z" }] },
      GROUPS[2],
      ...GROUPS.slice(0, 2),
    ];
    const usage = parseAgyUsage(envelope(scopedFirst))!;
    expect(usage.gemini.week?.used).toBeCloseTo(6, 9);
    expect(parseAgyUsage(envelope([GROUPS[2]]))).toEqual({ gemini: {}, partner: {} });
  });

  it("falls back to the exact pool group names when the ids change, but not to look-alikes", () => {
    const usage = parseAgyUsage(
      envelope([
        { name: "Claude and GPT models", buckets: [{ id: "x", window: "5h", remaining_fraction: 0.5, reset_time: "2026-11-21T19:00:00Z" }] },
        { name: "Gemini Models", buckets: [{ id: "y", window: "weekly", remaining_fraction: 0.2, reset_time: "2026-11-28T00:00:00Z" }] },
        { name: "Claude Opus models", buckets: [{ id: "z", window: "weekly", remaining_fraction: 0.9, reset_time: "2026-11-28T00:00:00Z" }] },
      ]),
    )!;
    expect(usage.partner.hour?.used).toBe(50);
    expect(usage.partner.week).toBeUndefined();
    expect(usage.gemini.week?.used).toBe(80);
  });

  it("rejects malformed fractions and missing resets instead of showing full or inventing a countdown", () => {
    const bucket = (extra: Record<string, unknown>) =>
      envelope([{ name: "Gemini Models", buckets: [{ id: "gemini-5h", window: "5h", reset_time: "2026-11-21T19:00:00Z", ...extra }] }]);
    expect(parseAgyUsage(bucket({ remaining_fraction: "unknown" }))!.gemini.hour).toBeUndefined();
    expect(parseAgyUsage(bucket({ remaining_fraction: 1.4 }))!.gemini.hour).toBeUndefined();
    expect(parseAgyUsage(bucket({ remaining_fraction: -0.1 }))!.gemini.hour).toBeUndefined();
    expect(parseAgyUsage(bucket({ remaining_fraction: 0.5, reset_time: undefined }))!.gemini.hour).toBeUndefined();
    expect(parseAgyUsage(bucket({ remaining_fraction: 0.5, reset_time: "soon" }))!.gemini.hour).toBeUndefined();
    // Number("") is 0: an empty fraction must not read as "nothing left".
    expect(parseAgyUsage(bucket({ remaining_fraction: "" }))!.gemini.hour).toBeUndefined();
    expect(parseAgyUsage(bucket({ remaining_fraction: null }))!.gemini.hour).toBeUndefined();
    // Unset timestamps and loose date spellings are not reset times.
    expect(parseAgyUsage(bucket({ remaining_fraction: 0.5, reset_time: "1970-01-01T00:00:00Z" }))!.gemini.hour).toBeUndefined();
    expect(parseAgyUsage(bucket({ remaining_fraction: 0.5, reset_time: "0001-01-01T00:00:00Z" }))!.gemini.hour).toBeUndefined();
    expect(parseAgyUsage(bucket({ remaining_fraction: 0.5, reset_time: "5" }))!.gemini.hour).toBeUndefined();
    expect(parseAgyUsage(bucket({ remaining_fraction: 0.5, reset_time: 1795000000 }))!.gemini.hour).toBeUndefined();
    // The edges of the range are readings, not errors.
    expect(parseAgyUsage(bucket({ remaining_fraction: 0 }))!.gemini.hour?.used).toBe(100);
    expect(parseAgyUsage(bucket({ remaining_fraction: 1 }))!.gemini.hour?.used).toBe(0);
    expect(parseAgyUsage(bucket({ remaining_fraction: "0.25" }))!.gemini.hour?.used).toBe(75);
    // camelCase spellings read the same.
    const camel = envelope([
      { name: "Gemini Models", buckets: [{ id: "gemini-5h", window: "5h", remainingFraction: 0.4, resetTime: "2026-11-21T19:00:00Z" }] },
    ]);
    expect(parseAgyUsage(camel)!.gemini.hour?.used).toBeCloseTo(60, 9);
  });

  it("leaves a pool slot empty when its own bucket is unreadable, instead of borrowing a neighbour", () => {
    const usage = parseAgyUsage(
      envelope([
        {
          name: "Gemini Models",
          buckets: [
            { id: "gemini-flash-weekly", window: "weekly", remaining_fraction: 0.01, reset_time: "2026-11-28T00:00:00Z" },
            { id: "gemini-weekly", window: "weekly", remaining_fraction: "unknown", reset_time: "2026-11-28T00:00:00Z" },
            { id: "gemini-5h", window: "5h", remaining_fraction: 0.5, reset_time: "2026-11-21T19:00:00Z" },
          ],
        },
      ]),
    )!;
    expect(usage.gemini.week).toBeUndefined();
    expect(usage.gemini.hour?.used).toBe(50);
  });

  it("keeps a model-scoped bucket out of the fallback even inside a pool group", () => {
    const usage = parseAgyUsage(
      envelope([
        { name: "Gemini Models", buckets: [{ id: "gemini-argon-wtu-weekly", window: "weekly", remaining_fraction: 0.1, reset_time: "2026-11-28T00:00:00Z" }] },
        { name: "Gemini Models", buckets: [{ id: "renamed", window: "monthly", remaining_fraction: 0.1, reset_time: "2026-11-28T00:00:00Z" }] },
      ]),
    )!;
    expect(usage).toEqual({ gemini: {}, partner: {} });
  });

  it("returns null when the shape is gone", () => {
    expect(parseAgyUsage({ command: { data: {} } })).toBeNull();
    expect(parseAgyUsage({ command: { data: { groups: {} } } })).toBeNull();
    expect(parseAgyUsage(null)).toBeNull();
  });
});

describe("trust", () => {
  it("trusts only a SUCCESS usage command with explicit zero turns and tokens", () => {
    expect(isTrustedEnvelope(envelope(GROUPS))).toBe(true);
    expect(isTrustedEnvelope(envelope(GROUPS, { status: "ERROR" }))).toBe(false);
    expect(isTrustedEnvelope(envelope(GROUPS, { command: { name: "prompt", data: {} } }))).toBe(false);
    expect(isTrustedEnvelope(envelope(GROUPS, { num_turns: undefined }))).toBe(false);
    expect(isTrustedEnvelope(envelope(GROUPS, { usage: { input_tokens: 0 } }))).toBe(false);
    expect(isTrustedEnvelope(envelope(GROUPS, { usage: { ...ZERO_USAGE, total_tokens: 3 } }))).toBe(false);
    expect(isTrustedEnvelope(envelope(GROUPS, { status: undefined }))).toBe(false);
    expect(isTrustedEnvelope(envelope(GROUPS, { command: { name: "Usage", data: {} } }))).toBe(false);
    expect(isTrustedEnvelope(envelope(GROUPS, { usage: null }))).toBe(false);
    // An unlisted counter reporting spend is still spend.
    expect(isTrustedEnvelope(envelope(GROUPS, { usage: { ...ZERO_USAGE, prompt_tokens: 12 } }))).toBe(false);
    expect(isTrustedEnvelope(envelope(GROUPS, { usage: { ...ZERO_USAGE, cache_write_tokens: "4" } }))).toBe(false);
  });

  it("does not read an empty or null counter as an explicit zero", () => {
    // Number("") is 0, so a lenient check would trust these.
    expect(isTrustedEnvelope(envelope(GROUPS, { num_turns: "" }))).toBe(false);
    expect(isTrustedEnvelope(envelope(GROUPS, { num_turns: null }))).toBe(false);
    expect(isTrustedEnvelope(envelope(GROUPS, { num_turns: false }))).toBe(false);
    expect(isTrustedEnvelope(envelope(GROUPS, { usage: { ...ZERO_USAGE, thinking_tokens: "" } }))).toBe(false);
    expect(isTrustedEnvelope(envelope(GROUPS, { usage: { ...ZERO_USAGE, cache_read_tokens: null } }))).toBe(false);
    expect(isTrustedEnvelope(envelope(GROUPS, { usage: { ...ZERO_USAGE, output_tokens: "0.5" } }))).toBe(false);
    // Protobuf JSON prints 64-bit counters as strings; a spelled-out zero is still a zero.
    expect(isTrustedEnvelope(envelope(GROUPS, { num_turns: "0", usage: { ...ZERO_USAGE, input_tokens: "0" } }))).toBe(true);
  });

  it("spentQuota flags any turn or token", () => {
    expect(spentQuota(envelope(GROUPS))).toBe(false);
    expect(spentQuota(envelope(GROUPS, { num_turns: 1 }))).toBe(true);
    expect(spentQuota(envelope(GROUPS, { usage: { input_tokens: 17000 } }))).toBe(true);
  });

  it("passes the CLI only an allowlisted environment", () => {
    const out = agyEnv({
      PATH: "/bin",
      HOME: "/h",
      OPENAI_ADMIN_KEY: "secret",
      GEMINI_API_KEY: "g",
      GOOGLE_API_KEY: "g",
      GOOGLE_APPLICATION_CREDENTIALS: "/creds.json",
      QUOTA_TOKEN: "q",
      DEVICE_TOKEN: "d",
      CURSOR_COOKIE: "c",
      STORE_DIR: "/data",
      AGY_BIN: "/abs/agy",
      NODE_OPTIONS: "--require /x.js",
      HTTPS_PROXY: "http://user:pass@proxy",
    });
    expect(out).toEqual({ PATH: "/bin", HOME: "/h", NO_COLOR: "1" });
  });
});

describe("resolveAgy", () => {
  const exe = process.platform === "win32" ? "agy.exe" : "agy";
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "agy-bin-"));
    // No real install or PATH entry may leak into these cases.
    vi.stubEnv("LOCALAPPDATA", path.join(dir, "no-local"));
    vi.stubEnv("PATH", "");
    vi.stubEnv("AGY_BIN", "");
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    await rm(dir, { recursive: true, force: true });
  });

  it("finds nothing on a host without agy", () => {
    expect(resolveAgy()).toBeNull();
  });

  it("takes AGY_BIN only as an absolute path to an existing file, and never falls back from it", async () => {
    const bin = path.join(dir, exe);
    await writeFile(bin, "");
    vi.stubEnv("PATH", dir);
    vi.stubEnv("AGY_BIN", bin);
    expect(resolveAgy()).toBe(bin);
    // Relative, missing, or a directory: null, even though PATH has a real agy.
    vi.stubEnv("AGY_BIN", exe);
    expect(resolveAgy()).toBeNull();
    vi.stubEnv("AGY_BIN", path.join(dir, "missing", exe));
    expect(resolveAgy()).toBeNull();
    vi.stubEnv("AGY_BIN", dir);
    expect(resolveAgy()).toBeNull();
  });

  it("searches only the absolute directories on PATH, never the working directory", async () => {
    const bin = path.join(dir, exe);
    await writeFile(bin, "");
    const relative = path.relative(process.cwd(), dir) || ".";
    // A drive-crossing relative() result is already absolute on Windows; "." always is relative.
    vi.stubEnv("PATH", [".", path.isAbsolute(relative) ? "" : relative].join(path.delimiter));
    expect(resolveAgy()).toBeNull();
    vi.stubEnv("PATH", ["", ".", dir].join(path.delimiter));
    expect(resolveAgy()).toBe(bin);
  });

  it("ignores a directory that is merely named like the executable", async () => {
    await mkdir(path.join(dir, exe));
    vi.stubEnv("PATH", dir);
    expect(resolveAgy()).toBeNull();
  });

  it.runIf(process.platform === "win32")("prefers the per-user Windows install over PATH", async () => {
    const onPath = path.join(dir, "agy.exe");
    await writeFile(onPath, "");
    const local = path.join(dir, "local");
    const installed = path.join(local, "agy", "bin", "agy.exe");
    await mkdir(path.dirname(installed), { recursive: true });
    await writeFile(installed, "");
    vi.stubEnv("PATH", dir);
    vi.stubEnv("LOCALAPPDATA", local);
    expect(resolveAgy()).toBe(installed);
  });
});

describe("agyCwd", () => {
  let root: string;

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), "agy-cwd-"));
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("creates an empty scratch folder and reuses it", () => {
    const dir = agyCwd(root);
    expect(dir).toBe(path.join(root, "usage-meter-agy"));
    expect(agyCwd(root)).toBe(dir);
  });

  it("refuses a scratch folder that has anything in it, or is not a folder", async () => {
    const dir = agyCwd(root)!;
    await writeFile(path.join(dir, "AGENTS.md"), "planted");
    expect(agyCwd(root)).toBeNull();
    await rm(dir, { recursive: true, force: true });
    await writeFile(dir, "a file where the folder should be");
    expect(agyCwd(root)).toBeNull();
  });
});

/** A fake child process: emits spawn, then whatever the test scripts. */
function fakeChild() {
  const child = Object.assign(new EventEmitter(), {
    stdout: new PassThrough(),
    stderr: new PassThrough(),
    kill: vi.fn(() => true),
  });
  return child;
}

describe("runAgyWith", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("spawns the fixed /usage argv with no shell, no stdin and an empty cwd", async () => {
    vi.stubEnv("OPENAI_ADMIN_KEY", "sk-admin-should-not-reach-agy");
    vi.stubEnv("GEMINI_API_KEY", "should-not-reach-agy");
    vi.stubEnv("QUOTA_TOKEN", "should-not-reach-agy");
    const child = fakeChild();
    const spawnFn = vi.fn(() => {
      queueMicrotask(() => {
        child.emit("spawn");
        child.stdout.end('{"ok":1}');
        child.stderr.end("account someone@example.com");
        setTimeout(() => child.emit("close", 0, null), 5);
      });
      return child;
    });
    const run = await runAgyWith(spawnFn as never)("/abs/agy");
    const [bin, args, opts] = spawnFn.mock.calls[0] as unknown as [string, string[], Record<string, unknown>];
    expect(bin).toBe("/abs/agy");
    expect(args).toEqual([...AGY_ARGS]);
    expect(args[1]).toBe("/usage");
    expect(args).toHaveLength(4);
    expect(opts).toMatchObject({ shell: false, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    expect(opts.cwd).toBe(path.join(tmpdir(), "usage-meter-agy"));
    const env = opts.env as Record<string, string>;
    expect(env.NO_COLOR).toBe("1");
    expect(Object.keys(env).filter((key) => /KEY|TOKEN|COOKIE|SECRET/i.test(key))).toEqual([]);
    expect(Object.values(env).join("\n")).not.toMatch(/should-not-reach-agy/);
    // stderr is drained, never returned.
    expect(run).toEqual({ stdout: '{"ok":1}', code: 0, signal: null, timedOut: false, overflow: false });
  });

  it("asks stderr only whether agy wants a login, and keeps none of it", async () => {
    const say = async (text: string) => {
      const child = fakeChild();
      const spawnFn = vi.fn(() => {
        queueMicrotask(() => {
          child.emit("spawn");
          child.stdout.end();
          child.stderr.end(text);
          setTimeout(() => child.emit("close", 1, null), 5);
        });
        return child;
      });
      return runAgyWith(spawnFn as never)("/abs/agy");
    };
    expect(await say("someone@example.com is not signed in")).toEqual({ stdout: "", code: 1, signal: null, timedOut: false, overflow: false, signIn: true });
    expect(await say("signed in as someone@example.com, then crashed")).not.toHaveProperty("signIn");
  });

  it("reports a spawn failure before launch as not started", async () => {
    const child = fakeChild();
    const spawnFn = vi.fn(() => {
      queueMicrotask(() => child.emit("error", Object.assign(new Error("ENOENT"), { code: "ENOENT" })));
      return child;
    });
    await expect(runAgyWith(spawnFn as never)("/abs/agy")).rejects.toBeInstanceOf(AgyNotStarted);
    const throwing = vi.fn(() => {
      throw new Error("spawn EINVAL");
    });
    await expect(runAgyWith(throwing as never)("/abs/agy.cmd")).rejects.toBeInstanceOf(AgyNotStarted);
  });

  it("treats an error after launch as a run to be judged, not as not started", async () => {
    const child = fakeChild();
    const spawnFn = vi.fn(() => {
      queueMicrotask(() => {
        child.emit("spawn");
        child.emit("error", new Error("kill EPERM"));
        child.emit("error", new Error("kill EPERM again"));
        setTimeout(() => child.emit("close", 1, null), 5);
      });
      return child;
    });
    await expect(runAgyWith(spawnFn as never)("/abs/agy")).resolves.toMatchObject({ code: 1, timedOut: false });
  });

  it("stops reading past 1 MiB, kills the child and reports the overflow", async () => {
    const child = fakeChild();
    child.kill.mockImplementation(() => {
      queueMicrotask(() => child.emit("close", null, "SIGKILL"));
      return true;
    });
    const spawnFn = vi.fn(() => {
      queueMicrotask(() => {
        child.emit("spawn");
        child.stdout.write(Buffer.alloc(1024 * 1024, 0x20));
        child.stdout.write("x");
      });
      return child;
    });
    const run = await runAgyWith(spawnFn as never)("/abs/agy");
    expect(run).toMatchObject({ overflow: true, timedOut: false, code: null });
    expect(run.stdout).toHaveLength(1024 * 1024);
    expect(child.kill).toHaveBeenCalledWith("SIGKILL");
  });

  it("settles a stopped run even when the child never closes, so it can be paused", async () => {
    vi.useFakeTimers();
    try {
      // kill() does nothing and "close" never comes: a helper holding the pipes open.
      const child = fakeChild();
      const spawnFn = vi.fn(() => {
        queueMicrotask(() => child.emit("spawn"));
        return child;
      });
      const pending = runAgyWith(spawnFn as never)("/abs/agy");
      let settled = false;
      void pending.then(() => {
        settled = true;
      });
      await vi.advanceTimersByTimeAsync(14_999);
      expect(child.kill).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(child.kill).toHaveBeenLastCalledWith("SIGTERM");
      await vi.advanceTimersByTimeAsync(2_000);
      expect(child.kill).toHaveBeenLastCalledWith("SIGKILL");
      expect(settled).toBe(false);
      await vi.advanceTimersByTimeAsync(2_000);
      expect(await pending).toEqual({ stdout: "", code: null, signal: null, timedOut: true, overflow: false });
      expect(child.kill).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("kills a run that never finishes and reports it as timed out", async () => {
    vi.useFakeTimers();
    try {
      const child = fakeChild();
      child.kill.mockImplementation(() => {
        queueMicrotask(() => child.emit("close", null, "SIGTERM"));
        return true;
      });
      const spawnFn = vi.fn(() => {
        queueMicrotask(() => child.emit("spawn"));
        return child;
      });
      const pending = runAgyWith(spawnFn as never)("/abs/agy");
      await vi.advanceTimersByTimeAsync(15_001);
      const run = await pending;
      expect(run).toMatchObject({ timedOut: true, signal: "SIGTERM" });
      expect(child.kill).toHaveBeenCalledWith("SIGTERM");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("Antigravity collector", () => {
  let storeDir: string;

  beforeEach(async () => {
    storeDir = await mkdtemp(path.join(tmpdir(), "agy-"));
    vi.stubEnv("STORE_DIR", storeDir);
    vi.stubEnv("ANTIGRAVITY_USAGE", "1");
    // These tests opt in, so nothing here may reach a real agy: a test that
    // forgets to install a runner finds no executable.
    setAgyForTests({
      runner: async () => {
        throw new Error("test did not install a runner");
      },
      resolve: () => null,
    });
  });

  afterEach(async () => {
    setAgyForTests();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    await rm(storeDir, { recursive: true, force: true });
  });

  const install = (runner: () => Promise<AgyRun>) => {
    const run = vi.fn(runner);
    setAgyForTests({ runner: run, resolve: () => "/abs/agy" });
    return run;
  };

  it("is skipped, and never spawns agy, without the opt-in", async () => {
    vi.stubEnv("ANTIGRAVITY_USAGE", "");
    const run = install(async () => good());
    expect((await collectAntigravity()).status.state).toBe("skipped");
    expect(run).not.toHaveBeenCalled();
  });

  it("skips without launching when agy is not on this host", async () => {
    const run = vi.fn(async () => good());
    setAgyForTests({ runner: run, resolve: () => null });
    expect((await collectAntigravity()).status).toMatchObject({ state: "skipped", detail: expect.stringMatching(/AGY_BIN/) });
    expect(run).not.toHaveBeenCalled();
  });

  it("feeds both pools from one CLI run and serves the cache only while opted in", async () => {
    const run = install(async () => good());
    const [gemini, partner] = await Promise.all([collectAntigravity(), collectAntigravityPartner()]);
    expect(run).toHaveBeenCalledTimes(1);
    expect(gemini).toMatchObject({ feedId: "antigravity", status: { state: "ok", detail: "5h 25% · week 6%" } });
    expect(partner).toMatchObject({ feedId: "antigravity-3p", status: { state: "ok" } });
    await collectAntigravity();
    expect(run).toHaveBeenCalledTimes(1);
    vi.stubEnv("ANTIGRAVITY_USAGE", "");
    expect((await collectAntigravity()).status.state).toBe("skipped");
    vi.stubEnv("ANTIGRAVITY_USAGE", "1");
    await collectAntigravity();
    expect(run).toHaveBeenCalledTimes(2);
  });

  const untrusted: [string, AgyRun][] = [
    ["a spent turn", ok(JSON.stringify(envelope([], { num_turns: 1 })))],
    ["a timeout with parseable output", { ...good(), timedOut: true, code: null, signal: "SIGTERM" }],
    ["an output overflow", { ...good(), overflow: true }],
    ["a nonzero exit with JSON", { ...good(), code: 1 }],
    ["plain text", ok("Please sign in at https://example.com/?user=someone@example.com")],
    ["truncated JSON", ok('{"status":"SUCCESS","num_turns":0,"usage":{')],
    ["missing accounting", ok(JSON.stringify({ ...envelope(GROUPS), usage: undefined }))],
    ["empty-string counters", ok(JSON.stringify(envelope(GROUPS, { num_turns: "", usage: { ...ZERO_USAGE, total_tokens: "" } })))],
    ["a different command", ok(JSON.stringify(envelope(GROUPS, { command: { name: "prompt", data: { groups: GROUPS } } })))],
    ["an error status", ok(JSON.stringify(envelope(GROUPS, { status: "ERROR" })))],
    ["a banner before the JSON", ok(`Update available for someone@example.com\n${JSON.stringify(envelope(GROUPS))}`)],
    ["no output at all", ok("")],
    ["a JSON array", ok("[]")],
    ["a kill signal with complete output", { ...good(), code: null, signal: "SIGKILL" }],
    ["a run that never closed", { stdout: "", code: null, signal: null, timedOut: true, overflow: false }],
  ];

  it.each(untrusted)("pauses after %s, so the other feed and later polls never launch agy again", async (_name, result) => {
    const run = install(async () => result);
    const first = await collectAntigravity();
    expect(first.status).toMatchObject({ state: "error", detail: expect.stringMatching(/paused/) });
    expect(first.status.detail).not.toMatch(/someone@example\.com|example\.com/);
    expect((await collectAntigravityPartner()).status.detail).toMatch(/paused/);
    expect((await collectAntigravity()).status.detail).toMatch(/paused/);
    expect(run).toHaveBeenCalledTimes(1);
    // Switching the opt-in off and on clears the pause.
    vi.stubEnv("ANTIGRAVITY_USAGE", "");
    await collectAntigravity();
    vi.stubEnv("ANTIGRAVITY_USAGE", "1");
    await collectAntigravity();
    expect(run).toHaveBeenCalledTimes(2);
  });

  it("never puts the CLI's own text in the status, and pauses after an unexpected failure", async () => {
    const run = install(async () => {
      throw new Error("Command failed: agy\nstderr: token ya29.PRIVATE for someone@example.com");
    });
    const result = await collectAntigravity();
    expect(result.status).toMatchObject({ state: "error", detail: expect.stringMatching(/paused/) });
    expect(result.status.detail).not.toMatch(/PRIVATE|someone|ya29/);
    expect((await collectAntigravityPartner()).status.detail).toMatch(/paused/);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("skips without pausing when agy could not be started, so a later install is picked up", async () => {
    let reason: "spawn" | "cwd" | null = "spawn";
    const run = install(async () => {
      if (reason) throw new AgyNotStarted(reason);
      return good();
    });
    expect((await collectAntigravity()).status).toMatchObject({ state: "skipped", detail: expect.stringMatching(/could not be started/) });
    reason = "cwd";
    expect((await collectAntigravityPartner()).status).toMatchObject({ state: "skipped", detail: expect.stringMatching(/scratch folder/) });
    reason = null;
    expect((await collectAntigravity()).status.state).toBe("ok");
    expect(run).toHaveBeenCalledTimes(3);
  });

  it("reports a changed data shape without pausing, because that run verifiably cost nothing", async () => {
    const run = install(async () => ok(JSON.stringify(envelope([], { command: { name: "usage", data: {} } }))));
    const first = await collectAntigravity();
    expect(first.status).toMatchObject({ state: "error", detail: expect.stringMatching(/format changed/) });
    expect(first.status.detail).not.toMatch(/paused/);
    await collectAntigravity();
    expect(run).toHaveBeenCalledTimes(2);
  });

  const tick = () => new Promise((resolve) => setImmediate(resolve));

  it("never launches a second run beside one still in flight, however long it takes", async () => {
    let release!: (run: AgyRun) => void;
    const run = install(() => new Promise<AgyRun>((resolve) => (release = resolve)));
    const started = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(started);
    const first = collectAntigravity();
    await tick();
    expect(run).toHaveBeenCalledTimes(1);
    // Ten minutes on, far past the one-minute cache, the first run is still out.
    clock.mockReturnValue(started + 10 * 60_000);
    const later = [collectAntigravityPartner(), collectAntigravity()];
    await tick();
    expect(run).toHaveBeenCalledTimes(1);
    release({ ...good(), timedOut: true, code: null, signal: null });
    const results = await Promise.all([first, ...later]);
    expect(results.map((r) => r.status.state)).toEqual(["error", "error", "error"]);
    expect((await collectAntigravity()).status.detail).toMatch(/paused/);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("reuses a clean reading for one minute, then runs agy again", async () => {
    const run = install(async () => good());
    const started = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(started);
    await collectAntigravity();
    clock.mockReturnValue(started + 59_999);
    await collectAntigravityPartner();
    expect(run).toHaveBeenCalledTimes(1);
    clock.mockReturnValue(started + 60_000);
    await collectAntigravity();
    expect(run).toHaveBeenCalledTimes(2);
  });

  it("joins the roster only when opted in and agy exists on this host", async () => {
    const bin = path.join(storeDir, process.platform === "win32" ? "agy.exe" : "agy");
    await writeFile(bin, "");
    const onRoster = async () => {
      const sources = await configuredSources();
      return [sources.has("antigravity"), sources.has("antigravity-3p")];
    };
    vi.stubEnv("AGY_BIN", bin);
    expect(await onRoster()).toEqual([true, true]);
    // AGY_BIN that points nowhere means no agy here, whatever else is installed.
    vi.stubEnv("AGY_BIN", path.join(storeDir, "missing", "agy"));
    expect(await onRoster()).toEqual([false, false]);
    vi.stubEnv("AGY_BIN", bin);
    vi.stubEnv("ANTIGRAVITY_USAGE", "");
    expect(await onRoster()).toEqual([false, false]);
  });

  it("tells apart off, not installed, signed out, paused and unsupported, each with a next step", async () => {
    vi.stubEnv("ANTIGRAVITY_USAGE", "");
    expect(await agyLocalStatus()).toEqual({ state: "off", paused: false });
    vi.stubEnv("ANTIGRAVITY_USAGE", "1");
    expect(await agyLocalStatus()).toMatchObject({ state: "problem", paused: false, title: "agy is not installed", next: expect.stringMatching(/AGY_BIN/) });

    install(async () => good());
    expect(await agyLocalStatus()).toEqual({ state: "waiting", paused: false });
    await collectAntigravity();
    expect(await agyLocalStatus()).toMatchObject({ state: "ok", okAt: expect.any(Number) });

    const after = async (run: AgyRun) => {
      install(async () => run);
      await collectAntigravity();
      return agyLocalStatus();
    };
    const signedOut = { state: "problem", paused: true, title: "agy is signed out", next: expect.stringMatching(/sign in/) };
    expect(await after(ok("Please sign in at https://example.com/"))).toMatchObject(signedOut);
    // It may say so on stderr, or print its address and then wait for a browser.
    expect(await after({ ...ok(""), code: 1, signIn: true })).toMatchObject(signedOut);
    expect(await after({ ...ok("Log in to continue: https://example.com/"), timedOut: true, code: null })).toMatchObject(signedOut);
    expect(await after({ ...ok(""), code: 1 })).toMatchObject({ paused: true, title: "agy stopped with an error" });
    expect(await after({ ...ok(""), timedOut: true, code: null })).toMatchObject({ paused: true, title: expect.stringMatching(/did not answer/) });
    expect(await after(ok(JSON.stringify(envelope([], { num_turns: 1 }))))).toMatchObject({ paused: true, title: expect.stringMatching(/spent a model turn/) });
    expect(await after(ok(JSON.stringify(envelope([], { command: { name: "usage", data: {} } }))))).toMatchObject({ paused: false, title: expect.stringMatching(/format changed/) });
  });

  it("starts agy once more after Try again, and pauses again if it still misbehaves", async () => {
    const run = install(async () => ok(JSON.stringify(envelope([], { num_turns: 1 }))));
    await collectAntigravity();
    await collectAntigravity();
    expect(run).toHaveBeenCalledTimes(1);
    resumeAgy();
    expect(await agyLocalStatus()).toEqual({ state: "waiting", paused: false });
    await Promise.all([collectAntigravity(), collectAntigravityPartner()]);
    await collectAntigravity();
    expect(run).toHaveBeenCalledTimes(2);
    expect((await agyLocalStatus()).paused).toBe(true);
  });

  it("errors for a pool the CLI did not report", async () => {
    install(async () => ok(JSON.stringify(envelope([GROUPS[0]]))));
    expect((await collectAntigravity()).status.state).toBe("ok");
    expect((await collectAntigravityPartner()).status.state).toBe("error");
  });
});

describe("5H windows keep their burn history", () => {
  it("starts a 5H window five hours before its reset, so earlier samples survive", () => {
    const now = Date.parse("2026-11-21T14:00:00Z");
    const resetAt = now + 4 * 60 * 60 * 1000;
    const store: Store = {
      title: "T",
      simulate: false,
      pollIntervalMs: 8000,
      feeds: DEFAULT_FEEDS,
      state: {},
      lastTickAt: now,
    };
    const first = applyCollectorWindows(store, "antigravity", { hour: { used: 10, resetAt, code: "5H" } }, now);
    const second = applyCollectorWindows(first, "antigravity", { hour: { used: 20, resetAt, code: "5H" } }, now + 3 * 60_000);
    const state = second.state.antigravity;
    expect(state.windows.hour.startedAt).toBe(resetAt - 5 * 60 * 60 * 1000);
    expect(state.samples?.hour?.map((s) => s.used)).toEqual([10, 20]);
    // The device shows the provider's own reset, not a derived one.
    const feed = toDevicePayload({ ...second, feeds: second.feeds.map((f) => ({ ...f, enabled: f.id === "antigravity" })) }, now + 3 * 60_000, new Set(["antigravity"])).f[0];
    expect(feed.w.find((w) => w.k === "5H")?.r).toBe(237);
  });

  it("gives each window code its real length and leaves plain slots alone", () => {
    const HOUR = 60 * 60 * 1000;
    expect(windowMs("hour", "5H")).toBe(5 * HOUR);
    expect(windowMs("week", "M")).toBe(30 * 24 * HOUR);
    // OpenCode carries its weekly meter in the day slot.
    expect(windowMs("day", "W")).toBe(7 * 24 * HOUR);
    expect(windowMs("week", "W")).toBe(7 * 24 * HOUR);
    // No code, or a label that names no length, keeps the slot's own length.
    expect(windowMs("hour")).toBe(HOUR);
    expect(windowMs("day", "D")).toBe(24 * HOUR);
    expect(windowMs("week")).toBe(7 * 24 * HOUR);
    expect(windowMs("week", "BAL")).toBe(7 * 24 * HOUR);
  });

  it("starts a monthly window thirty days before its reset and an uncoded one a slot back", () => {
    const now = Date.parse("2026-11-21T14:00:00Z");
    const resetAt = Date.parse("2026-12-01T00:00:00Z");
    const store: Store = { title: "T", simulate: false, pollIntervalMs: 8000, feeds: DEFAULT_FEEDS, state: {}, lastTickAt: now };
    const monthly = applyCollectorWindows(store, "cursor", { week: { used: 40, resetAt, code: "M" } }, now);
    const later = applyCollectorWindows(monthly, "cursor", { week: { used: 41, resetAt, code: "M" } }, now + 3 * 60_000);
    expect(later.state.cursor.windows.week.startedAt).toBe(resetAt - 30 * 24 * 60 * 60 * 1000);
    expect(later.state.cursor.samples?.week?.map((s) => s.used)).toEqual([40, 41]);
    const plain = applyCollectorWindows(store, "antigravity", { week: { used: 5, resetAt } }, now);
    expect(plain.state.antigravity.windows.week.startedAt).toBe(resetAt - 7 * 24 * 60 * 60 * 1000);
    // Without a provider reset the fallback is the window's own length, not the slot's.
    const noReset = applyCollectorWindows(store, "antigravity", { hour: { used: 5, code: "5H" } }, now);
    const feed = toDevicePayload({ ...noReset, feeds: noReset.feeds.map((f) => ({ ...f, enabled: f.id === "antigravity" })) }, now, new Set(["antigravity"])).f[0];
    expect(feed.w.find((w) => w.k === "5H")?.r).toBe(300);
  });
});
