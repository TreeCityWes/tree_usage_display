import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { webhookRequest } from "@/lib/alerts";
import type { FeedConfig, Store } from "@/lib/types";

const HOUR = 60 * 60 * 1000;
const MINUTE = 60_000;

describe("webhookRequest", () => {
  it("sends Discord webhooks a content field", () => {
    const req = webhookRequest("https://discord.com/api/webhooks/123/abc", "hello");
    expect(req.contentType).toBe("application/json");
    expect(JSON.parse(req.body)).toEqual({ content: "hello" });
  });

  it("sends ntfy topics a plain text line", () => {
    const req = webhookRequest("https://ntfy.sh/my-topic", "hello");
    expect(req.contentType).toBe("text/plain");
    expect(req.body).toBe("hello");
  });

  it("falls back to a text field for Slack and everything else", () => {
    for (const url of [
      "https://hooks.slack.com/services/T/B/X",
      "https://example.internal/hook",
      "not a url",
    ]) {
      const req = webhookRequest(url, "hello");
      expect(JSON.parse(req.body)).toEqual({ text: "hello" });
    }
  });

  it("does not mistake a non-webhook discord.com path for a webhook", () => {
    expect(JSON.parse(webhookRequest("https://discord.com/channels/1", "hi").body)).toEqual({
      text: "hi",
    });
  });
});

describe("notifyAlerts", () => {
  let storeDir: string;
  let posts: { url: string; body: string; contentType: string }[];
  const originalUrl = process.env.WEBHOOK_URL;

  const feed: FeedConfig = {
    id: "claude",
    label: "Claude",
    short: "CLAUDE",
    unit: "%",
    color: "#36ff9a",
    limits: { hour: 100, day: 100, week: 100 },
    burnPerMinute: 0,
    source: "claude",
  };

  beforeEach(async () => {
    storeDir = await mkdtemp(path.join(os.tmpdir(), "alerts-test-"));
    process.env.STORE_DIR = storeDir;
    process.env.WEBHOOK_URL = "https://discord.com/api/webhooks/1/token";
    // Claude is a collector source — mark it configured so notifyAlerts can fire.
    process.env.CLAUDE_USAGE = "1";
    posts = [];
    vi.resetModules();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init: RequestInit) => {
        posts.push({
          url,
          body: String(init.body),
          contentType: (init.headers as Record<string, string>)["content-type"],
        });
        return new Response("ok", { status: 200 });
      }),
    );
  });

  afterEach(async () => {
    delete process.env.STORE_DIR;
    delete process.env.CLAUDE_USAGE;
    if (originalUrl === undefined) delete process.env.WEBHOOK_URL;
    else process.env.WEBHOOK_URL = originalUrl;
    vi.unstubAllGlobals();
    await rm(storeDir, { recursive: true, force: true });
  });

  /** One live feed with a real-clock window, so the store's tick does not roll it over. */
  async function seed(usedPct: number) {
    const { writeStore } = await import("../src/lib/store");
    const now = Date.now();
    return writeStore((store: Store) => ({
      ...store,
      feeds: [feed],
      state: {
        claude: {
          windows: {
            hour: { used: usedPct, startedAt: now, resetAt: now + HOUR, code: "5H" },
            day: { used: 0, startedAt: now },
            week: { used: 0, startedAt: now },
          },
          metered: ["hour"],
        },
      },
    }));
  }

  it("posts once when a feed crosses into crit, then stays quiet while it stays there", async () => {
    const { notifyAlerts } = await import("@/lib/alerts");
    const now = Date.now();
    await seed(92);

    expect(await notifyAlerts(now)).toEqual(["AI Usage Monitor: Claude at 92% (5H window)"]);
    expect(posts).toHaveLength(1);
    expect(JSON.parse(posts[0].body)).toEqual({
      content: "AI Usage Monitor: Claude at 92% (5H window)",
    });

    expect(await notifyAlerts(now + 5 * MINUTE)).toEqual([]);
    expect(posts).toHaveLength(1);
  });

  it("posts nothing in demo mode, and sends the alert once demo is switched off", async () => {
    const { notifyAlerts } = await import("@/lib/alerts");
    const { writeStore } = await import("../src/lib/store");
    const now = Date.now();
    await seed(92);
    await writeStore((store: Store) => ({ ...store, demo: true }));

    expect(await notifyAlerts(now)).toEqual([]);
    expect(posts).toHaveLength(0);

    await writeStore((store: Store) => ({ ...store, demo: false }));
    expect(await notifyAlerts(now + MINUTE)).toEqual(["AI Usage Monitor: Claude at 92% (5H window)"]);
    expect(posts).toHaveLength(1);
  });

  it("sends one recovery line once the feed drops back to ok", async () => {
    const { notifyAlerts } = await import("@/lib/alerts");
    const now = Date.now();
    await seed(92);
    await notifyAlerts(now);

    await seed(12);
    const messages = await notifyAlerts(now + 61 * MINUTE);
    expect(messages).toEqual(["AI Usage Monitor: Claude recovered, now 12% (5H window)"]);
    expect(posts).toHaveLength(2);
  });

  it("throttles repeat crits to one per hour but always lets the recovery through", async () => {
    const { notifyAlerts } = await import("@/lib/alerts");
    const now = Date.now();
    await seed(92);
    await notifyAlerts(now);
    expect(posts).toHaveLength(1);

    // The all-clear is never held back by the cooldown.
    await seed(10);
    expect(await notifyAlerts(now + 10 * MINUTE)).toEqual([
      "AI Usage Monitor: Claude recovered, now 10% (5H window)",
    ]);
    expect(posts).toHaveLength(2);

    // Re-entering crit inside the cooldown stays quiet...
    await seed(95);
    expect(await notifyAlerts(now + 20 * MINUTE)).toEqual([]);
    expect(posts).toHaveLength(2);

    // ...and once the hour since the last send has lapsed, the next crit goes out.
    await seed(10);
    await notifyAlerts(now + 81 * MINUTE);
    await seed(97);
    expect(await notifyAlerts(now + 142 * MINUTE)).toEqual([
      "AI Usage Monitor: Claude at 97% (5H window)",
    ]);
  });

  it("sends a crit held back by the cooldown once the hour is up, if the feed is still crit", async () => {
    const { notifyAlerts } = await import("@/lib/alerts");
    const now = Date.now();
    await seed(92);
    await notifyAlerts(now);
    await seed(10);
    await notifyAlerts(now + 10 * MINUTE);
    expect(posts).toHaveLength(2);

    // Crit again inside the cooldown, and it stays there.
    await seed(95);
    expect(await notifyAlerts(now + 20 * MINUTE)).toEqual([]);
    expect(await notifyAlerts(now + 69 * MINUTE)).toEqual([]);
    expect(await notifyAlerts(now + 71 * MINUTE)).toEqual(["AI Usage Monitor: Claude at 95% (5H window)"]);
    // Once only.
    expect(await notifyAlerts(now + 80 * MINUTE)).toEqual([]);
    expect(posts).toHaveLength(3);
  });

  it("sends no recovery for a crit that was held back and never announced", async () => {
    const { notifyAlerts } = await import("@/lib/alerts");
    const now = Date.now();
    await seed(92);
    await notifyAlerts(now);
    await seed(10);
    await notifyAlerts(now + 10 * MINUTE);
    await seed(95);
    await notifyAlerts(now + 20 * MINUTE);
    await seed(10);
    expect(await notifyAlerts(now + 30 * MINUTE)).toEqual([]);
    expect(posts).toHaveLength(2);
  });

  it("retries a transition whose webhook send failed on the next run", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("connect ECONNREFUSED");
      }),
    );
    const { notifyAlerts } = await import("@/lib/alerts");
    const { readStore } = await import("../src/lib/store");
    const now = Date.now();
    await seed(92);

    // The send fails, so the crit transition stays unrecorded instead of
    // burning the cooldown on a message nobody received...
    expect(await notifyAlerts(now)).toHaveLength(1);
    expect((await readStore()).alerts?.claude).toBeUndefined();

    // ...and the next run redetects it and delivers.
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init: RequestInit) => {
        posts.push({
          url,
          body: String(init.body),
          contentType: (init.headers as Record<string, string>)["content-type"],
        });
        return new Response("ok", { status: 200 });
      }),
    );
    expect(await notifyAlerts(now + 3 * MINUTE)).toEqual([
      "AI Usage Monitor: Claude at 92% (5H window)",
    ]);
    expect(posts).toHaveLength(1);
    expect((await readStore()).alerts?.claude).toEqual({
      level: "crit",
      notifiedAt: now + 3 * MINUTE,
    });
  });

  it("respects the feed's own crit threshold", async () => {
    const { notifyAlerts } = await import("@/lib/alerts");
    const { writeStore } = await import("../src/lib/store");
    const now = Date.now();
    await seed(55);
    expect(await notifyAlerts(now)).toEqual([]);

    await writeStore((store: Store) => ({
      ...store,
      feeds: [{ ...feed, warnAt: 30, critAt: 50 }],
    }));
    expect(await notifyAlerts(now + 61 * MINUTE)).toEqual([
      "AI Usage Monitor: Claude at 55% (5H window)",
    ]);
  });

  it("skips ghosted and disabled feeds", async () => {
    const { notifyAlerts } = await import("@/lib/alerts");
    const { writeStore } = await import("../src/lib/store");
    await seed(95);
    await writeStore((store: Store) => ({
      ...store,
      feeds: [{ ...feed, ghost: true }],
    }));
    expect(await notifyAlerts(Date.now())).toEqual([]);

    await writeStore((store: Store) => ({
      ...store,
      feeds: [{ ...feed, enabled: false }],
    }));
    expect(await notifyAlerts(Date.now())).toEqual([]);
    expect(posts).toHaveLength(0);
  });

  it("skips unconfigured collector feeds", async () => {
    delete process.env.CLAUDE_USAGE;
    const { notifyAlerts } = await import("@/lib/alerts");
    await seed(95);
    expect(await notifyAlerts(Date.now())).toEqual([]);
    expect(posts).toHaveLength(0);
  });

  it("tracks levels without burning the cooldown when no webhook is configured", async () => {
    delete process.env.WEBHOOK_URL;
    const { notifyAlerts } = await import("@/lib/alerts");
    const { readStore } = await import("../src/lib/store");
    await seed(92);

    expect(await notifyAlerts(Date.now())).toEqual([]);
    expect(posts).toHaveLength(0);
    const store = await readStore();
    expect(store.alerts?.claude).toEqual({ level: "crit" });
  });

  it("swallows a failing webhook so the collect run still succeeds", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("connect ECONNREFUSED");
      }),
    );
    const { notifyAlerts } = await import("@/lib/alerts");
    await seed(92);
    await expect(notifyAlerts(Date.now())).resolves.toHaveLength(1);
  });
});
