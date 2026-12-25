import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Every collector the runner can call, replaced by a spy that records the call and returns an
// "ok" status without touching the network, the filesystem or a child process.
const spies = vi.hoisted(() => {
  const make = (name: string) =>
    vi.fn(async () => ({ status: { state: "ok" as const, detail: `${name} ran` } }));
  return {
    collectOpenAI: make("openai"),
    collectAnthropic: make("anthropic"),
    collectClaude: make("claude"),
    collectClaudeFable: make("claude-fable"),
    collectCodex: make("codex"),
    collectOpencode: make("opencode"),
    collectKimi: make("kimi"),
    collectKimiApi: make("kimi-api"),
    collectZai: make("zai"),
    collectCursor: make("cursor"),
    collectGrok: make("grok"),
    collectGrokSub: make("grok-sub"),
    collectAntigravity: make("antigravity"),
    collectAntigravityPartner: make("antigravity-3p"),
    collectOllama: make("ollama"),
    collectElevenLabs: make("elevenlabs"),
    collectCopilot: make("copilot"),
    collectOpenRouter: make("openrouter"),
    collectDeepSeek: make("deepseek"),
    notifyAlerts: vi.fn(async () => {}),
  };
});

vi.mock("@/lib/collectors/openai", () => ({ collectOpenAI: spies.collectOpenAI }));
vi.mock("@/lib/collectors/anthropic", () => ({ collectAnthropic: spies.collectAnthropic }));
vi.mock("@/lib/collectors/claude", () => ({
  collectClaude: spies.collectClaude,
  collectClaudeFable: spies.collectClaudeFable,
}));
vi.mock("@/lib/collectors/codex", () => ({ collectCodex: spies.collectCodex }));
vi.mock("@/lib/collectors/opencode", () => ({ collectOpencode: spies.collectOpencode }));
vi.mock("@/lib/collectors/kimi", () => ({
  collectKimi: spies.collectKimi,
  collectKimiApi: spies.collectKimiApi,
}));
vi.mock("@/lib/collectors/zai", () => ({ collectZai: spies.collectZai }));
vi.mock("@/lib/collectors/cursor", () => ({ collectCursor: spies.collectCursor }));
vi.mock("@/lib/collectors/grok", () => ({ collectGrok: spies.collectGrok }));
vi.mock("@/lib/collectors/grok-sub", () => ({ collectGrokSub: spies.collectGrokSub }));
vi.mock("@/lib/collectors/antigravity", () => ({
  collectAntigravity: spies.collectAntigravity,
  collectAntigravityPartner: spies.collectAntigravityPartner,
}));
vi.mock("@/lib/collectors/ollama", () => ({ collectOllama: spies.collectOllama }));
vi.mock("@/lib/collectors/elevenlabs", () => ({ collectElevenLabs: spies.collectElevenLabs }));
vi.mock("@/lib/collectors/copilot", () => ({ collectCopilot: spies.collectCopilot }));
vi.mock("@/lib/collectors/openrouter", () => ({ collectOpenRouter: spies.collectOpenRouter }));
vi.mock("@/lib/collectors/deepseek", () => ({ collectDeepSeek: spies.collectDeepSeek }));
vi.mock("@/lib/alerts", () => ({ notifyAlerts: spies.notifyAlerts }));

const collectorSpies = Object.entries(spies).filter(([name]) => name !== "notifyAlerts");
const collectorCalls = () => collectorSpies.reduce((n, [, spy]) => n + spy.mock.calls.length, 0);

describe("collectors in demo mode", () => {
  let storeDir: string;
  let fetchSpy: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    storeDir = await mkdtemp(path.join(tmpdir(), "collectors-demo-"));
    vi.stubEnv("STORE_DIR", storeDir);
    fetchSpy = vi.fn(async () => {
      throw new Error("no network in this test");
    });
    vi.stubGlobal("fetch", fetchSpy);
    for (const [, spy] of Object.entries(spies)) spy.mockClear();
    vi.resetModules();
  });

  afterEach(async () => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    await rm(storeDir, { recursive: true, force: true });
  });

  async function setDemo(demo: boolean) {
    const { writeStore } = await import("@/lib/store");
    await writeStore((store) => ({ ...store, demo }));
  }

  it("runs no collector, no alert and no fetch while demo is on, even when forced", async () => {
    await setDemo(true);
    const { maybeCollect, getCollectorStatus, DEMO_PAUSED_DETAIL } = await import(
      "@/lib/collectors/run"
    );

    const polled = await maybeCollect({ wait: false });
    const waited = await maybeCollect({ wait: true });
    const forced = await maybeCollect({ force: true, wait: true });

    expect(collectorCalls()).toBe(0);
    expect(spies.notifyAlerts).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
    for (const status of [polled, waited, forced, getCollectorStatus()]) {
      expect(status.lastAt).toBeNull();
      expect(status.providers).toHaveLength(collectorSpies.length);
      expect(status.providers.every((p) => p.state === "skipped" && p.detail === DEMO_PAUSED_DETAIL)).toBe(true);
    }

    const { readStore } = await import("@/lib/store");
    expect((await readStore()).collectors?.lastRunAt).toBeUndefined();
  });

  it("collects on the first poll after demo is switched off", async () => {
    await setDemo(true);
    const { maybeCollect } = await import("@/lib/collectors/run");
    await maybeCollect({ wait: true });
    expect(collectorCalls()).toBe(0);

    await setDemo(false);
    const status = await maybeCollect({ wait: true });

    expect(collectorSpies.every(([, spy]) => spy.mock.calls.length === 1)).toBe(true);
    expect(spies.notifyAlerts).toHaveBeenCalledTimes(1);
    expect(status.lastAt).not.toBeNull();
    expect(status.providers.every((p) => p.state === "ok")).toBe(true);
  });

  it("persists only CLI login failures and clears them on recovery", async () => {
    await setDemo(false);
    const { CollectorError } = await import("@/lib/collectors/http");
    const { maybeCollect } = await import("@/lib/collectors/run");
    const { readStore } = await import("@/lib/store");
    spies.collectClaude.mockRejectedValueOnce(new CollectorError("session expired", 401));
    spies.collectCodex.mockRejectedValueOnce(new CollectorError("timeout"));
    spies.collectOpenAI.mockRejectedValueOnce(new CollectorError("invalid key", 401));
    await maybeCollect({ force: true });
    const signedOut = async () =>
      Object.entries((await readStore()).collectors?.health ?? {}).flatMap(([id, h]) => (h.code === "login-expired" ? [id] : []));
    expect(await signedOut()).toEqual(["claude"]);
    await maybeCollect({ force: true });
    expect(await signedOut()).toEqual([]);
  });

  it("sends no alert and reports paused when demo is switched on during a collect", async () => {
    await setDemo(false);
    let release = () => {};
    spies.collectOpenAI.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () => resolve({ status: { state: "ok" as const, detail: "openai ran" } });
        }),
    );
    const { maybeCollect, getCollectorStatus, DEMO_PAUSED_DETAIL } = await import(
      "@/lib/collectors/run"
    );

    const running = maybeCollect({ wait: true });
    await vi.waitFor(() => expect(spies.collectOpenAI).toHaveBeenCalledTimes(1));
    await setDemo(true);
    release();
    const finished = await running;

    expect(spies.notifyAlerts).not.toHaveBeenCalled();
    for (const status of [finished, getCollectorStatus()]) {
      expect(status.lastAt).toBeNull();
      expect(status.providers.every((p) => p.detail === DEMO_PAUSED_DETAIL)).toBe(true);
    }
  });

  it("records history for the feeds a collect read, and none in demo mode", async () => {
    const claude = { status: { state: "ok" as const, detail: "claude ran" }, feedId: "claude",
      windows: { hour: { used: 40, resetAt: Date.now() + 3_600_000, code: "5H" } } };
    spies.collectClaude.mockImplementation(async () => claude);
    try {
      const { maybeCollect } = await import("@/lib/collectors/run");
      await setDemo(true);
      await maybeCollect({ force: true, wait: true });
      expect(await readdir(storeDir)).not.toContain("history.jsonl");
      await setDemo(false);
      await maybeCollect({ force: true, wait: true });
      const lines = (await readFile(path.join(storeDir, "history.jsonl"), "utf8")).trim().split("\n");
      expect(lines.map((line) => JSON.parse(line))).toMatchObject([{ f: "claude", w: "hour", c: "5H", p: 40 }]);
    } finally {
      spies.collectClaude.mockImplementation(async () => ({ status: { state: "ok" as const, detail: "claude ran" } }));
    }
  });
});
