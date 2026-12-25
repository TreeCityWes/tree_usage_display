import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CollectorProviderStatus, CollectorStatus, FeedSource, Store } from "@/lib/types";

vi.mock(import("node:os"), async (importOriginal) => ({ ...(await importOriginal()), homedir: vi.fn() }));

const MIN = 60_000;
const T0 = Date.UTC(2026, 11, 24, 12);
const KEY = "oc_sk_REVOKEDkey0123456789";
const USAGE = { usage: { rolling: { percent: 12, resetsAt: null }, weekly: { percent: 30, resetsAt: null } } };
const UNAUTHORIZED = { type: "error", error: { type: "AuthError", message: "Unauthorized" } };

type Reply = { status?: number; body?: unknown; headers?: Record<string, string> } | Error;

describe("collector schedule and health", () => {
  let dir: string;
  let calls: string[];
  let reply: (url: string) => Reply | Promise<Reply>;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "collect-schedule-"));
    vi.mocked(homedir).mockReturnValue(dir);
    vi.stubEnv("STORE_DIR", dir);
    const { SECRET_KEYS } = await import("@/lib/secrets");
    for (const name of [...SECRET_KEYS, "KIMI_API_KEY", "KIMI_CODING_API_KEY", "GLM_API_KEY", "CODEX_HOME", "GROK_HOME"]) vi.stubEnv(name, "");
    vi.useFakeTimers({ toFake: ["Date"], now: T0 });
    calls = [];
    reply = () => ({ status: 401, body: UNAUTHORIZED });
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL) => {
      calls.push(String(url));
      const r = await reply(String(url));
      if (r instanceof Error) throw r;
      return new Response(JSON.stringify(r.body ?? {}), { status: r.status ?? 200, headers: r.headers });
    }));
    vi.resetModules();
  });

  afterEach(async () => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    await rm(dir, { recursive: true, force: true });
  });

  const run = () => import("@/lib/collectors/run");
  const secrets = async (patch: Record<string, string>) => (await import("@/lib/secrets")).writeSecrets(patch);
  const of = (status: CollectorStatus, id: FeedSource) => status.providers.find((p) => p.id === id) as CollectorProviderStatus;
  /** One poll after `minutes`, as the dashboard and the display make them. */
  const poll = async (minutes = 0) => {
    vi.setSystemTime(Date.now() + minutes * MIN);
    return (await run()).maybeCollect({ wait: true });
  };
  const force = async (source?: FeedSource) => (await run()).maybeCollect({ force: true, wait: true, source });

  it("explains a refused key, and leaves the endpoint alone for longer each time", async () => {
    await secrets({ OPENCODE_API_KEY: KEY });
    const first = of(await poll(), "opencode");
    expect(first).toMatchObject({
      state: "error", code: "key-rejected", title: "OpenCode Go did not accept the key", since: T0, checkedAt: T0, nextTryAt: T0 + 10 * MIN,
    });
    expect(first.detail).toBe('401 {"type":"AuthError","message":"Unauthorized"}');
    expect(first.lastOkAt).toBeUndefined();

    const tries: number[] = [];
    for (let m = 1; m <= 120; m += 1) {
      const before = calls.length;
      await poll(1);
      if (calls.length > before) tries.push(m);
    }
    expect(tries).toEqual([10, 30, 60, 90, 120]);
    expect(of(await poll(), "opencode").since).toBe(T0);
  });

  it("tries a new key on the next poll, and clears the problem", async () => {
    await secrets({ OPENCODE_API_KEY: KEY });
    await poll();
    reply = () => ({ body: USAGE });
    await secrets({ OPENCODE_API_KEY: "oc_sk_new" });
    const now = of(await poll(), "opencode");
    expect(calls).toHaveLength(2);
    expect(now).toMatchObject({ state: "ok", code: "ok", lastOkAt: T0, fix: [] });
    expect(now.since).toBeUndefined();
    expect(now.nextTryAt).toBeUndefined();
  });

  it("lets a check by hand through the wait, without pushing the next try out", async () => {
    await secrets({ OPENCODE_API_KEY: KEY, ZAI_API_KEY: "zai-key-1234" });
    await poll();
    expect(calls).toHaveLength(2);
    for (let i = 0; i < 4; i += 1) await force("opencode");
    expect(calls.slice(2).every((url) => url.includes("opencode.ai"))).toBe(true);
    expect(calls).toHaveLength(6);
    expect(of((await run()).getCollectorStatus(), "opencode").nextTryAt).toBe(T0 + 10 * MIN);
  });

  it("honours Retry-After", async () => {
    await secrets({ OPENCODE_API_KEY: KEY });
    reply = () => ({ status: 429, body: {}, headers: { "Retry-After": "3000" } });
    expect(of(await poll(), "opencode")).toMatchObject({ code: "rate-limited", nextTryAt: T0 + 50 * MIN });
    await poll(49);
    expect(calls).toHaveLength(1);
    await poll(1);
    expect(calls).toHaveLength(2);
  });

  it("comes back quickly after a network failure", async () => {
    await secrets({ OPENCODE_API_KEY: KEY });
    reply = () => new TypeError("fetch failed", { cause: Object.assign(new Error("dns"), { code: "EAI_AGAIN" }) });
    expect(of(await poll(), "opencode")).toMatchObject({ code: "network", detail: "fetch failed (EAI_AGAIN)", nextTryAt: T0 + MIN });
    reply = () => ({ body: USAGE });
    expect(of(await poll(1), "opencode").code).toBe("ok");
  });

  it("remembers when a problem began, and the last good reading, across a restart", async () => {
    await secrets({ OPENCODE_API_KEY: KEY });
    reply = () => ({ body: USAGE });
    await poll();
    reply = () => ({ status: 401, body: UNAUTHORIZED });
    await poll(3);
    vi.resetModules();
    const later = of(await poll(2 * 1440), "opencode");
    expect(later).toMatchObject({ code: "key-rejected", since: T0 + 3 * MIN, lastOkAt: T0 });
    const store = JSON.parse(await readFile(path.join(dir, "store.json"), "utf8")) as Store;
    expect(store.collectors?.health).toEqual({ opencode: { code: "key-rejected", since: T0 + 3 * MIN } });
  });

  it("notices a new CLI login at once, and never renews one itself", async () => {
    await secrets({ GROK_USAGE: "1" });
    const file = path.join(dir, ".grok", "auth.json");
    const login = (expires: number) => JSON.stringify({ "https://auth.x.ai::1": { key: "grok-token-value", expires_at: new Date(expires).toISOString() } });
    expect(of(await poll(), "grok-sub")).toMatchObject({ code: "login-expired", title: "SuperGrok is not signed in on this server" });

    await mkdir(path.dirname(file));
    await writeFile(file, login(T0 - MIN));
    expect(of(await poll(1), "grok-sub")).toMatchObject({ code: "login-expired", title: "The SuperGrok login has expired" });
    expect(calls).toHaveLength(0);

    const renewed = login(T0 + 600 * MIN);
    await writeFile(file, renewed);
    reply = (url) => (url.includes("cli-chat-proxy") ? { body: { creditUsagePercent: 21, periodType: "WEEKLY" } } : { status: 500 });
    expect(of(await poll(1), "grok-sub")).toMatchObject({ code: "ok" });
    expect(await readFile(file, "utf8")).toBe(renewed);
  });

  it("reports a refused CLI login as a login, not as a key", async () => {
    await secrets({ CLAUDE_USAGE: "1" });
    await mkdir(path.join(dir, ".claude"));
    await writeFile(path.join(dir, ".claude", ".credentials.json"), JSON.stringify({ claudeAiOauth: { accessToken: "claude-secret-token" } }));
    reply = () => ({ status: 401, body: { type: "error", error: { type: "authentication_error", message: "bad token claude-secret-token" } } });
    const status = await poll();
    for (const id of ["claude", "claude-fable"] as const) {
      expect(of(status, id)).toMatchObject({ code: "login-expired", fix: [{ command: "claude" }, { command: "claude auth login" }] });
    }
    expect(JSON.stringify(status)).not.toContain("claude-secret-token");
  });

  it("says what stopped the SuperGrok pool when the other endpoint has no limit to show", async () => {
    await secrets({ GROK_USAGE: "1" });
    await mkdir(path.join(dir, ".grok"));
    await writeFile(path.join(dir, ".grok", "auth.json"), JSON.stringify({ key: "grok-token-value" }));
    reply = (url) => (url.includes("cli-chat-proxy") ? { body: { config: { used: { val: 0 } } } } : { status: 503 });
    expect(of(await poll(), "grok-sub")).toMatchObject({ state: "error", code: "provider-down" });
    reply = (url) => (url.includes("cli-chat-proxy") ? { body: { config: { used: { val: 0 } } } } : { status: 200 });
    expect(of(await force("grok-sub"), "grok-sub")).toMatchObject({ state: "skipped", code: "no-plan" });
  });

  it("passes xAI's own refusal on instead of a shrug", async () => {
    await secrets({ XAI_MANAGEMENT_KEY: "xai-token-abcdefghij", XAI_TEAM_ID: "team-12345" });
    expect(of(await poll(), "grok").code).toBe("key-rejected");
    reply = () => ({ status: 404 });
    expect(of(await force("grok"), "grok")).toMatchObject({ code: "no-permission", title: "xAI does not know this team ID" });
  });

  it("tells GitHub's used-up hourly allowance from a missing permission, both sent as 403", async () => {
    await secrets({ COPILOT_USAGE_TOKEN: "github_pat_abcdef" });
    reply = (url) => (url.endsWith("/user") ? { body: { login: "monalisa" } } : { status: 403, headers: { "x-ratelimit-remaining": "0" } });
    expect(of(await poll(), "copilot").code).toBe("rate-limited");
    reply = (url) => (url.endsWith("/user") ? { body: { login: "monalisa" } } : { status: 403 });
    expect(of(await force("copilot"), "copilot").code).toBe("no-permission");
  });

  it("asks Cursor once when the cookie is refused, and falls back only for older plans", async () => {
    await secrets({ CURSOR_COOKIE: "user_1%3A%3Ajwtvalue" });
    expect(of(await poll(), "cursor")).toMatchObject({ code: "key-rejected", title: "Cursor did not accept the session cookie" });
    expect(calls).toHaveLength(1);
    reply = (url) => (url.includes("usage-summary") ? { status: 404 } : { body: { "gpt-4": { numRequests: 5, maxRequestUsage: 500 } } });
    expect(of(await force("cursor"), "cursor").code).toBe("ok");
  });

  it("never shows a credential the provider echoes back", async () => {
    const plain = "0123abcd4567efgh.ZaiSecretTail";
    await secrets({ OPENCODE_API_KEY: KEY, ZAI_API_KEY: plain });
    reply = (url) =>
      url.includes("z.ai")
        ? { body: { success: false, code: 1002, msg: `Invalid token ${plain}` } }
        : { status: 401, body: { error: { type: "AuthError", message: `key ${KEY} was revoked` } } };
    const status = await poll();
    expect(of(status, "zai")).toMatchObject({ code: "key-rejected", detail: "1002 Invalid token [redacted]" });
    const everything = JSON.stringify(status) + (await readFile(path.join(dir, "store.json"), "utf8"));
    for (const secret of [KEY, plain, "ZaiSecretTail", "REVOKED"]) expect(everything).not.toContain(secret);
  });

  it("calls nothing for a feed that is switched off, and starts again when it is back on", async () => {
    await secrets({ OPENCODE_API_KEY: KEY });
    const { writeStore } = await import("@/lib/store");
    const enable = (enabled: boolean) =>
      writeStore((store) => ({ ...store, feeds: store.feeds.map((f) => (f.source === "opencode" ? { ...f, enabled } : f)) }));
    await enable(false);
    expect(of(await poll(), "opencode")).toMatchObject({ code: "off", fix: [] });
    expect(calls).toHaveLength(0);
    await enable(true);
    expect(of(await poll(), "opencode").code).toBe("key-rejected");
    await enable(false);
    const off = of(await poll(), "opencode");
    expect(off.code).toBe("off");
    expect(off.since).toBeUndefined();
  });

  it("shows the fast providers without waiting for a slow one", async () => {
    await secrets({ OPENCODE_API_KEY: KEY, MOONSHOT_PLATFORM_KEY: "moonshot-platform" });
    let answer: (r: Reply) => void = () => {};
    reply = (url) => (url.includes("moonshot") ? new Promise<Reply>((resolve) => (answer = resolve)) : { body: USAGE });
    const { maybeCollect, getCollectorStatus } = await run();
    const all = maybeCollect({ wait: true });
    await vi.waitFor(() => expect(getCollectorStatus().lastAt).not.toBeNull(), 4000);
    expect(of(getCollectorStatus(), "opencode").code).toBe("ok");
    expect(of(getCollectorStatus(), "kimi-api").checkedAt).toBeUndefined();
    // Polls meanwhile neither wait nor start it a second time.
    await maybeCollect({ wait: false });
    expect(calls).toHaveLength(2);
    answer({ body: { data: { available_balance: 5 } } });
    expect(of(await all, "kimi-api").code).toBe("ok");
  });

  it("gives up on a collector that never answers", async () => {
    vi.useFakeTimers({ now: T0, toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.doMock("@/lib/collectors/kimi", () => ({
      collectKimi: async () => ({ status: { state: "skipped", detail: "", code: "not-configured" } }),
      collectKimiApi: () => new Promise(() => {}),
    }));
    try {
      const { maybeCollect, getCollectorStatus, RUN_TIMEOUT_MS } = await run();
      const all = maybeCollect({ wait: true });
      let landed = false;
      void all.then(() => (landed = true));
      // By the real clock: a busy disk can need any number of turns.
      for (const until = performance.now() + 20_000; !landed && performance.now() < until; ) {
        await vi.advanceTimersByTimeAsync(RUN_TIMEOUT_MS / 50);
        await new Promise((resolve) => setImmediate(resolve));
      }
      expect(landed).toBe(true);
      expect(of(getCollectorStatus(), "kimi-api")).toMatchObject({ state: "error", code: "network", detail: "No result after 25 seconds" });
    } finally {
      vi.doUnmock("@/lib/collectors/kimi");
    }
  }, 30_000);

  describe("routes", () => {
    const TOKEN = { "X-Quota-Token": "admin-token" };
    beforeEach(() => vi.stubEnv("QUOTA_TOKEN", "admin-token"));

    it("POST /api/collect?source= runs one provider and returns its health", async () => {
      await secrets({ OPENCODE_API_KEY: KEY, ZAI_API_KEY: "zai-key-1234" });
      const { POST } = await import("@/app/api/collect/route");
      const post = (query: string, headers: Record<string, string> = TOKEN) =>
        POST(new Request(`http://localhost/api/collect${query}`, { method: "POST", headers }));
      const res = await post("?source=opencode");
      const body = await res.json();
      expect(body.provider).toMatchObject({ id: "opencode", code: "key-rejected" });
      expect(body.providers.length).toBeGreaterThan(1);
      expect(calls).toHaveLength(1);
      expect((await post("?source=manual")).status).toBe(400);
      expect((await post("?source=")).status).toBe(400);
      expect((await post("?source=opencode", {})).status).toBe(401);
    });

    it("GET /api/health sums up, fails only when asked to be strict, and keeps to the read guard", async () => {
      await secrets({ OPENCODE_API_KEY: KEY });
      const { GET } = await import("@/app/api/health/route");
      const get = (query = "", headers: Record<string, string> = {}) => GET(new Request(`http://localhost/api/health${query}`, { headers }));
      await poll();
      const res = await get();
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body).toMatchObject({ state: "down", ok: false, problems: 1, checkedAt: T0 });
      expect(body.providers).toEqual([]);
      expect((await get("?ready=1")).status).toBe(503);
      vi.stubEnv("QUOTA_TOKEN", "admin");
      const details = await (await get("", { "X-Quota-Token": "admin" })).json();
      expect(details.providers.map((p: CollectorProviderStatus) => p.id)).toEqual(["opencode"]);
      expect((await get("?strict=1")).status).toBe(503);
      vi.stubEnv("DEVICE_TOKEN", "screen-token");
      expect((await get()).status).toBe(401);
      expect((await get("", { "X-Quota-Token": "screen-token" })).status).toBe(200);
    });
  });
});
