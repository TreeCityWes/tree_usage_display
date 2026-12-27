import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AlertLogEntry } from "@/lib/alert-message";
import type { AlertPrefs, CollectorProviderStatus, FeedConfig, QuietHours, Store } from "@/lib/types";

/** Whole runs against a fake clock, a real store in a temp folder and a fake network. */

const MIN = 60_000;
const HOUR = 60 * MIN;
/** A Tuesday, 12:00 local time. */
const T0 = new Date(2026, 10, 3, 12, 0).getTime();
const HOOK = "https://hooks.example.com/a";
const SECOND = "https://hooks.example.com/b";

const feed = (id: "claude" | "codex", over: Partial<FeedConfig> = {}): FeedConfig => ({
  id,
  label: id === "claude" ? "Claude" : "Codex",
  short: id.toUpperCase(),
  unit: "%",
  color: "#36ff9a",
  limits: { hour: 100, day: 100, week: 100 },
  burnPerMinute: 0,
  source: id,
  ...over,
});

describe("alert runs", () => {
  let dir: string;
  let now: number;
  /** Plain text of every message that was accepted, with where it went. */
  let sent: { url: string; text: string }[];
  /** Status per address; anything not listed answers 200. "down" refuses the connection. */
  let network: Record<string, number | "down">;
  let calls: number;
  let readings: Record<string, { pct: number; resetAt: number; code?: string }>;
  const env: Record<string, string | undefined> = {};

  const load = () => import("@/lib/alerts");
  const texts = () => sent.map((m) => m.text.replace("AI Usage Monitor: ", ""));
  const setEnv = (key: string, value: string | undefined) => {
    if (!(key in env)) env[key] = process.env[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  };

  async function patch(change: Partial<Store> | ((store: Store) => Partial<Store>)) {
    const { writeStore } = await import("@/lib/store");
    await writeStore((store) => ({ ...store, ...(typeof change === "function" ? change(store) : change) }));
  }
  const prefs = (alertPrefs: AlertPrefs, quiet?: QuietHours) => patch({ alertPrefs, ...(quiet ? { quiet } : {}) });

  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "alert-events-"));
    setEnv("STORE_DIR", dir);
    setEnv("WEBHOOK_URL", HOOK);
    for (const key of ["WEBHOOK_URL_2", "WEBHOOK_URL_3", "TELEGRAM_BOT_TOKEN", "TELEGRAM_CHAT_ID"]) setEnv(key, undefined);
    setEnv("CLAUDE_USAGE", "1");
    setEnv("CODEX_USAGE", "1");
    vi.useFakeTimers({ toFake: ["Date"] });
    now = T0;
    vi.setSystemTime(now);
    vi.resetModules();
    vi.doMock("node:dns/promises", () => ({ lookup: async () => [{ address: "192.0.2.1", family: 4 }] }));
    sent = [];
    network = {};
    calls = 0;
    readings = { claude: { pct: 10, resetAt: T0 + 5 * HOUR } };
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      calls += 1;
      const answer = network[url] ?? 200;
      if (answer === "down") throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED" } });
      if (answer < 300) sent.push({ url, text: JSON.parse(String(init.body)).text });
      return new Response("secret page contents", { status: answer });
    });
    await patch({ feeds: [feed("claude")] });
  });

  afterEach(async () => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.doUnmock("node:dns/promises");
    for (const [key, value] of Object.entries(env)) setEnv(key, value);
    await rm(dir, { recursive: true, force: true });
  });

  /** One collection `minutes` later. `failing` feeds report an error; the rest report `readings`. */
  async function run(minutes = 3, failing: Record<string, Partial<CollectorProviderStatus>> = {}) {
    now += minutes * MIN;
    vi.setSystemTime(now);
    const { applyCollectorWindows } = await import("@/lib/quotas");
    const { writeStore } = await import("@/lib/store");
    const sources = Object.keys(readings) as ("claude" | "codex")[];
    await writeStore((store) => {
      let next = store;
      const okAt = { ...store.collectors?.okAt };
      for (const id of sources) {
        if (failing[id]) continue;
        const { pct, resetAt, code = "5H" } = readings[id];
        next = applyCollectorWindows(next, id, { [code === "5H" ? "hour" : "week"]: { used: pct, resetAt, code } }, now);
        okAt[id] = now;
      }
      return { ...next, collectors: { firstRunAt: store.collectors?.firstRunAt ?? now, lastRunAt: now, okAt } };
    });
    const providers = sources.map((id) => ({
      id,
      label: id,
      state: failing[id] ? ("error" as const) : ("ok" as const),
      detail: failing[id] ? "Request failed" : "Fine.",
      code: failing[id] ? ("unknown" as const) : ("ok" as const),
      title: "",
      fix: [],
      ...failing[id],
    }));
    const { notifyAlerts } = await load();
    return notifyAlerts(now, providers);
  }
  const at = async (pct: number, minutes = 3) => {
    readings.claude = { ...readings.claude, pct };
    return run(minutes);
  };
  const log = async (): Promise<AlertLogEntry[]> => (await (await load()).alertsPayload(now)).log;
  /** A new process on the same data folder. */
  const restart = () => vi.resetModules();

  describe("levels", () => {
    it("by default says only critical and recovered", async () => {
      for (const pct of [10, 75, 92, 95, 12]) await at(pct);
      expect(texts()).toEqual([
        expect.stringMatching(/^Claude at 92% of its 5-hour limit\./),
        expect.stringMatching(/^Claude recovered, now 12% of its 5-hour limit\./),
      ]);
    });

    it("sends the recovery once a feed is normal again, also when it eases down through the warning band", async () => {
      for (const pct of [92, 80, 75]) await at(pct);
      expect(sent).toHaveLength(1);
      restart();
      for (const pct of [74, 12, 30, 75, 12]) await at(pct);
      expect(texts().map((t) => t.split(" of its")[0])).toEqual(["Claude at 92%", "Claude recovered, now 12%"]);
    });

    it("owes no recovery to a feed that never got past the warning band", async () => {
      await prefs({ onWarn: true });
      for (const pct of [75, 80, 12]) await at(pct);
      expect(sent).toHaveLength(1);
    });

    it("says each step from warning to critical to ok when warnings are on", async () => {
      await prefs({ onWarn: true });
      for (const pct of [10, 75, 92, 12]) await at(pct);
      expect(texts().map((t) => t.split(" of its")[0])).toEqual(["Claude at 75%", "Claude at 92%", "Claude recovered, now 12%"]);
    });

    it("a warning never holds back the critical that follows it", async () => {
      await prefs({ onWarn: true });
      await at(72);
      await at(91);
      expect(sent).toHaveLength(2);
    });

    it("flapping around either threshold is one message an hour", async () => {
      await prefs({ onWarn: true });
      for (let i = 0; i < 9; i += 1) await at(i % 2 ? 69 : 71);
      expect(sent).toHaveLength(1);
      sent = [];
      for (let i = 0; i < 9; i += 1) await at(i % 2 ? 89 : 91);
      expect(sent).toHaveLength(1);
    });

    it("falls back to the warning when critical is switched off", async () => {
      await prefs({ onCrit: false, onWarn: true, onRecover: false });
      await at(95);
      await at(96);
      await at(5);
      expect(texts().map((t) => t.split(" of its")[0])).toEqual(["Claude at 95%"]);
    });

    it("sends nothing with every event off, and nothing late when they come back on", async () => {
      await prefs({ onCrit: false, onRecover: false });
      await at(95);
      await prefs({});
      await at(96);
      expect(sent).toEqual([]);
    });

    it("reminds on schedule while critical, and stops with it", async () => {
      await prefs({ reminderMin: 30 });
      await at(92);
      for (let i = 0; i < 20; i += 1) await at(94);
      expect(texts().map((t) => t.split(" of its")[0])).toEqual(["Claude at 92%", "Claude still at 94%", "Claude still at 94%"]);
      await at(10);
      for (let i = 0; i < 20; i += 1) await at(10);
      expect(sent).toHaveLength(4);
    });

    it("does not remind about a number that is no longer being read", async () => {
      await prefs({ reminderMin: 5 });
      await at(92);
      for (let i = 0; i < 4; i += 1) await run(3, { claude: {} });
      const before = sent.length;
      for (let i = 0; i < 10; i += 1) await run(3, { claude: {} });
      expect(sent).toHaveLength(before);
    });

    it("puts everything from one run in one message", async () => {
      await patch({ feeds: [feed("claude"), feed("codex")] });
      readings = { claude: { pct: 92, resetAt: T0 + 5 * HOUR }, codex: { pct: 97, resetAt: T0 + 90 * HOUR, code: "W" } };
      await run();
      expect(sent).toHaveLength(1);
      expect(sent[0].text).toMatch(/2 usage updates: Claude, Codex\n- Claude at 92%.*\n- Codex at 97% of its weekly limit/);
    });

    it("survives a restart without repeating itself", async () => {
      await at(92);
      restart();
      await at(93);
      expect(sent).toHaveLength(1);
      await at(5);
      expect(sent).toHaveLength(2);
    });
  });

  describe("resets", () => {
    const next = (hours = 5) => ({ pct: 1, resetAt: now + 3 * MIN + hours * HOUR });
    beforeEach(() => prefs({ onReset: true }));

    it("says so once when a well-used window resets", async () => {
      readings.claude = { pct: 84, resetAt: T0 + 5 * MIN };
      await run();
      readings.claude = next();
      await run();
      await run();
      expect(texts()).toEqual([expect.stringMatching(/^Claude's 5-hour limit has reset\. It was at 84% and is now at 1%\. Next reset at 17:0/)]);
    });

    it("is off by default", async () => {
      await prefs({});
      readings.claude = { pct: 84, resetAt: T0 + 5 * MIN };
      await run();
      readings.claude = next();
      await run();
      expect(sent).toEqual([]);
    });

    it("stays quiet when little had been used", async () => {
      readings.claude = { pct: 49, resetAt: T0 + 5 * MIN };
      await run();
      readings.claude = next();
      await run();
      expect(sent).toEqual([]);
    });

    it("replaces the recovery message instead of adding to it", async () => {
      readings.claude = { pct: 95, resetAt: T0 + 5 * MIN };
      await run();
      readings.claude = next();
      await run();
      expect(texts()).toEqual([expect.stringMatching(/^Claude at 95%/), expect.stringMatching(/has reset\. It was at 95%/)]);
      // The next critical is still limited to one an hour, and the level was recorded.
      const { readStore } = await import("@/lib/store");
      expect((await readStore()).alerts?.claude.level).toBe("ok");
    });

    it("ignores a reset time that wobbles, creeps or jumps while usage stays", async () => {
      const base = T0 + 4 * HOUR;
      for (const offset of [0, 90_000, -90_000, 20 * MIN, 0, HOUR, 2 * HOUR, 0, -HOUR, 3 * HOUR]) {
        readings.claude = { pct: 84, resetAt: base + offset };
        await run();
      }
      expect(sent).toEqual([]);
    });

    it("ignores one odd reading, but believes an early reset that lasts", async () => {
      readings.claude = { pct: 84, resetAt: T0 + 4 * HOUR };
      await run();
      readings.claude = { pct: 0, resetAt: T0 + 9 * HOUR };
      await run();
      readings.claude = { pct: 84, resetAt: T0 + 4 * HOUR };
      await run();
      await run();
      expect(sent).toEqual([]);

      readings.claude = { pct: 0, resetAt: T0 + 9 * HOUR };
      await run();
      await run();
      await run();
      expect(sent).toHaveLength(1);
    });

    it("does not take the slow decay of a rolling window for a reset", async () => {
      for (let pct = 90; pct > 2; pct -= 4) {
        readings.claude = { pct, resetAt: now + 3 * MIN + 5 * HOUR };
        await run(35);
      }
      expect(texts().filter((t) => t.includes("reset."))).toEqual([]);
    });

    it("waits for usage when the provider moves the reset time first", async () => {
      readings.claude = { pct: 84, resetAt: T0 + 5 * MIN };
      await run();
      readings.claude = { pct: 84, resetAt: T0 + 5 * HOUR };
      await run();
      readings.claude = { pct: 0, resetAt: T0 + 5 * HOUR };
      await run();
      expect(sent).toHaveLength(1);
    });

    it("tells a reset that happened during a short restart, not one from hours ago", async () => {
      readings.claude = { pct: 84, resetAt: T0 + 5 * MIN };
      await run();
      restart();
      readings.claude = { pct: 1, resetAt: T0 + 5 * HOUR };
      await run(30);
      expect(sent).toHaveLength(1);

      sent = [];
      readings.claude = { pct: 84, resetAt: now + 5 * MIN };
      await run();
      await run(240);
      expect(sent).toEqual([]);
    });

    it("does not lose or repeat a reset whose message failed", async () => {
      readings.claude = { pct: 84, resetAt: T0 + 5 * MIN };
      await run();
      network[HOOK] = "down";
      readings.claude = next();
      await run();
      network = {};
      await run();
      await run();
      expect(sent).toHaveLength(1);
    });
  });

  describe("feeds that go quiet", () => {
    beforeEach(() => prefs({ onStale: true }));
    const expired = { claude: { detail: "401 unauthorized Bearer abc.def" } };

    it("says so once after ten minutes, with the reason and no secret", async () => {
      await run();
      for (let i = 0; i < 8; i += 1) await run(3, expired);
      expect(texts()).toEqual(["No readings from Claude for 12 min. 401 unauthorized [redacted]."]);
    });

    it("uses the collector's own title and first fix", async () => {
      await run();
      for (let i = 0; i < 4; i += 1) await run(3, { claude: { title: "Sign-in expired", fix: [{ text: "Run claude and sign in again." }], detail: "HTTP 401" } });
      expect(texts()[0]).toBe("No readings from Claude for 12 min. Sign-in expired. Run claude and sign in again.");
    });

    it("tells again after it came back and went quiet again", async () => {
      await run();
      for (let i = 0; i < 5; i += 1) await run(3, expired);
      await run();
      for (let i = 0; i < 5; i += 1) await run(3, expired);
      expect(sent).toHaveLength(2);
    });

    it("gives providers time after a restart or a night without collections", async () => {
      await run();
      restart();
      await run(8 * 60, expired);
      await run(3, expired);
      expect(sent).toEqual([]);
      for (let i = 0; i < 3; i += 1) await run(3, expired);
      expect(sent).toHaveLength(1);
      restart();
      for (let i = 0; i < 6; i += 1) await run(3, expired);
      expect(sent).toHaveLength(1);
    });

    it("is off by default", async () => {
      await prefs({});
      await run();
      for (let i = 0; i < 8; i += 1) await run(3, expired);
      expect(sent).toEqual([]);
    });
  });

  describe("Telegram guidance", () => {
    const token = "123456:" + "a".repeat(30);
    const url = `https://api.telegram.org/bot${token}/sendMessage`;
    beforeEach(() => {
      setEnv("TELEGRAM_BOT_TOKEN", token);
      setEnv("TELEGRAM_CHAT_ID", "-1012345");
      now = T0 - 4 * HOUR;
      readings.claude = { pct: 20, code: "W", resetAt: T0 + 3 * 24 * HOUR };
    });

    it("sends the weekly review only on Monday after 9, retrying and remembering delivery", async () => {
      now = T0 - 28 * HOUR;
      await prefs({ telegramWeekly: true, quietHours: true }, { start: "22:00", end: "10:00" });
      await run();
      await run(60);
      expect(calls).toBe(0);
      network[url] = 500;
      await run(60);
      expect((await log())[0].status).toBe("failed");
      network = {};
      await run();
      restart();
      await run();
      await run(1440);
      expect(sent.map(m => m.url)).toEqual([url]);
      expect(sent[0].text).toContain("Weekly subscription report");
    });

    it("waits for quiet hours, retries failure, and remembers acceptance across restarts", async () => {
      await prefs({ telegramMorning: true, quietHours: true }, { start: "23:00", end: "09:00" });
      await run();
      expect(calls).toBe(0);
      network[url] = 500;
      await run(60);
      expect((await log())[0].status).toBe("failed");
      network = {};
      await run();
      restart();
      await run();
      expect(sent.map(m => m.url)).toEqual([url]);
      expect(sent[0].text).toContain("Morning budget");
      expect(sent[0].text).toContain("points more today");
      expect(sent[0].text).toContain("Try Claude");
    });

    it("never catches up a missed morning at noon, and skips demo mode", async () => {
      await prefs({ telegramMorning: true, telegramEvening: true });
      await run(240);
      await patch({ demo: true });
      await run(480);
      expect(calls).toBe(0);
    });

    it("sends a forecast once per reset, independently of ordinary thresholds", async () => {
      await prefs({ telegramForecast: true });
      readings.claude = { pct: 60, resetAt: now + 3 * HOUR };
      await run();
      restart();
      await run();
      expect(sent.map(m => m.url)).toEqual([url]);
      expect(sent[0].text).toContain("Claude 5H may run out");
      readings.claude.resetAt += 5 * HOUR;
      await run(300);
      expect(sent).toHaveLength(2);
    });
  });

  describe("quiet hours", () => {
    const night: QuietHours = { start: "23:00", end: "07:00" };
    /** Moves the clock so the next run() lands on this time. */
    const goTo = (day: number, hour: number, minute = 0) => {
      now = new Date(2026, 10, day, hour, minute).getTime() - 3 * MIN;
    };

    it("holds alerts across midnight and sends one summary when they end", async () => {
      await prefs({ quietHours: true, onReset: true }, night);
      goTo(3, 22, 30);
      await at(10);
      goTo(3, 23, 30);
      await at(92);
      goTo(4, 2, 15);
      await at(20);
      restart();
      goTo(4, 6, 57);
      await at(20);
      expect(sent).toEqual([]);
      expect((await (await load()).alertsPayload(now)).held).toBe(2);
      expect((await log()).map((e) => e.status)).toEqual(["held", "held"]);

      goTo(4, 7, 0);
      await at(20);
      expect(texts()).toEqual([
        "2 alerts held during quiet hours\n- Tue 23:30: Claude at 92% of its 5-hour limit, now 20%.\n- 02:15: Claude recovered, now 20% of its 5-hour limit.",
      ]);
      expect((await log()).map((e) => e.status)).toEqual(["sent", "summary", "summary"]);
      await at(20);
      expect(sent).toHaveLength(1);
    });

    it("sends straight away when the preference is off", async () => {
      await prefs({}, night);
      goTo(4, 2);
      await at(92);
      expect(sent).toHaveLength(1);
    });

    it("folds a flapping night into one line per event, and holds reminders back", async () => {
      await prefs({ quietHours: true, reminderMin: 5 }, night);
      goTo(3, 23, 10);
      for (let i = 0; i < 6; i += 1) await at(i % 2 ? 10 : 95, 61);
      goTo(4, 7, 5);
      await at(95);
      expect(sent).toHaveLength(1);
      expect(sent[0].text.split("\n")).toHaveLength(3);
      await at(95, 6);
      expect(texts()[1]).toMatch(/^Claude still at 95%/);
    });

    it("includes what happens in the very run that ends them, and keeps everything if that fails", async () => {
      await prefs({ quietHours: true }, night);
      await patch({ feeds: [feed("claude"), feed("codex")] });
      readings.codex = { pct: 5, resetAt: T0 + 90 * HOUR, code: "W" };
      goTo(4, 3);
      await at(95);
      network[HOOK] = 503;
      goTo(4, 7, 1);
      readings.codex.pct = 99;
      await run();
      expect(sent).toEqual([]);
      network = {};
      await run();
      expect(sent).toHaveLength(1);
      expect(sent[0].text).toMatch(/2 alerts held[^]*03:00: Claude at 95%[^]*Codex at 99%/);
      await run();
      expect(sent).toHaveLength(1);
    });

    it("lets go of held alerts when quiet hours are switched off", async () => {
      await prefs({ quietHours: true }, night);
      goTo(4, 3);
      await at(95);
      await patch({ quiet: null });
      await run();
      expect(sent).toHaveLength(1);
    });
  });

  describe("delivery", () => {
    it("retries with today's number, and shows it as one line in the log", async () => {
      network[HOOK] = "down";
      await at(92);
      await at(93);
      network = {};
      await at(94, 6);
      expect(texts()).toEqual([expect.stringMatching(/^Claude at 94%/)]);
      expect(await log()).toEqual([
        expect.objectContaining({ status: "sent", attempts: 3, title: "Claude at 94% of its 5-hour limit" }),
      ]);
    });

    it("drops an alert that was over before it could be delivered", async () => {
      network[HOOK] = "down";
      await at(92);
      network = {};
      await at(10);
      expect(sent).toEqual([]);
      expect((await log())[0]).toMatchObject({ status: "failed", results: [{ ok: false, detail: expect.stringMatching(/Nothing answered/) }] });
    });

    it("backs off from a dead destination, and tries at once when its address changes", async () => {
      network[HOOK] = "down";
      await at(92);
      for (let i = 0; i < 40; i += 1) await at(92);
      expect(calls).toBeLessThan(9);
      expect(calls).toBeGreaterThan(4);
      setEnv("WEBHOOK_URL", SECOND);
      await at(92);
      expect(sent).toHaveLength(1);
    });

    it("drops a missed Telegram alert when the topic changes", async () => {
      const token = "123456:" + "a".repeat(30);
      setEnv("TELEGRAM_BOT_TOKEN", token);
      setEnv("TELEGRAM_CHAT_ID", "-1012345");
      setEnv("TELEGRAM_THREAD_ID", "12");
      network[`https://api.telegram.org/bot${token}/sendMessage`] = 500;
      await at(92);
      expect((await log())[0].status).toBe("partial");
      restart();
      network = {};
      setEnv("TELEGRAM_THREAD_ID", "13");
      await at(94);
      expect(sent.map((m) => m.url)).toEqual([HOOK]);
    });

    it("does not replay a missed notification to a replacement webhook", async () => {
      setEnv("WEBHOOK_URL_2", SECOND);
      network[SECOND] = 500;
      await at(92);
      restart();
      setEnv("WEBHOOK_URL_2", "https://hooks.example.com/new");
      await at(94);
      expect(sent.map((m) => m.url)).toEqual([HOOK]);
    });

    it("does not announce an old critical reading while collection is failing", async () => {
      network[HOOK] = 500;
      await at(95);
      network = {};
      await run(12, { claude: { code: "network" } });
      expect(sent).toEqual([]);
      await at(95);
      expect(sent).toHaveLength(1);
    });

    it("sends to every destination, and later only to the one that missed it", async () => {
      setEnv("WEBHOOK_URL_2", SECOND);
      network[SECOND] = 500;
      await at(92);
      expect(sent.map((m) => m.url)).toEqual([HOOK]);
      expect((await log())[0].status).toBe("partial");
      restart();
      network = {};
      await at(93);
      expect(sent.map((m) => m.url)).toEqual([HOOK, SECOND]);
      expect((await log())[0]).toMatchObject({ status: "sent", attempts: 2 });
      await at(94);
      expect(sent).toHaveLength(2);
    });

    it("retries the still-critical part of a mixed batch", async () => {
      setEnv("WEBHOOK_URL_2", SECOND);
      await prefs({ onRecover: false });
      await patch({ feeds: [feed("claude"), feed("codex")] });
      readings = { claude: { pct: 92, resetAt: T0 + 5 * HOUR }, codex: { pct: 97, resetAt: T0 + 90 * HOUR, code: "W" } };
      network[SECOND] = 500;
      await run();
      network = {};
      readings.claude.pct = 5;
      await run();
      expect(sent.map((m) => m.url)).toEqual([HOOK, SECOND]);
      expect(sent[1].text).toContain("Codex");
      expect(sent[1].text).not.toContain("Claude");
    });

    it("does not deliver the missed copy once the alert is over", async () => {
      setEnv("WEBHOOK_URL_2", SECOND);
      await prefs({ onRecover: false });
      network[SECOND] = "down";
      await at(92);
      network = {};
      await at(5);
      await at(5);
      expect(sent.map((m) => m.url)).toEqual([HOOK]);
    });

    it("one wrong address does not stop the others or retry forever", async () => {
      setEnv("WEBHOOK_URL_2", "http://169.254.169.254/latest");
      await at(92);
      await at(93);
      expect(sent).toHaveLength(1);
      expect(calls).toBe(1);
      expect((await log())[0].results.find((r) => !r.ok)?.detail).toMatch(/does not send alerts to that address/);
    });

    it("with no destination it keeps a log, without repeating itself", async () => {
      setEnv("WEBHOOK_URL", undefined);
      for (let i = 0; i < 9; i += 1) await at(i % 2 ? 89 : 91);
      expect(calls).toBe(0);
      expect((await log()).map((e) => [e.status, e.title])).toEqual([["none", "Claude at 91% of its 5-hour limit"]]);
    });

    it("keeps the last 50 alerts, privately, and shrugs off a damaged file", async () => {
      const { updateBook } = await import("@/lib/alert-book");
      const entry = (i: number): AlertLogEntry => ({ id: String(i), at: i, kind: "alert", level: "ok", title: "t", items: [], status: "sent", results: [] });
      await updateBook((book) => ({ ...book, log: Array.from({ length: 70 }, (_, i) => entry(i)) }));
      expect(await log()).toHaveLength(50);
      const file = path.join(dir, "alerts.json");
      expect(JSON.parse(await readFile(file, "utf8")).log).toHaveLength(50);

      restart();
      await writeFile(file, '{"marks":{"checkedAt":1,"feeds":{"claude":null}},"held":[1],"retries":[{}],"log":"x"');
      expect(await log()).toEqual([]);
      restart();
      await writeFile(file, '{"marks":{"checkedAt":1,"feeds":{"claude":null}},"held":[1],"retries":[{}],"log":"x"}');
      await at(92);
      expect(sent).toHaveLength(1);
    });
  });
});
