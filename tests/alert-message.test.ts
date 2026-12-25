import { describe, expect, it } from "vitest";
import {
  bodyLines,
  cleanText,
  clockTime,
  composeAlert,
  composeSummary,
  composeTest,
  duration,
  messageText,
  parseTarget,
  webhookRequest,
  type AlertEvent,
  type AlertMessage,
  type AlertService,
} from "@/lib/alert-message";

const MIN = 60_000;
const HOUR = 60 * MIN;
/** A Tuesday, 12:20 local time. */
const NOW = new Date(2026, 10, 3, 12, 20).getTime();

const event = (over: Partial<AlertEvent> = {}): AlertEvent => ({
  kind: "crit",
  feedId: "claude",
  label: "Claude",
  at: NOW,
  pct: 92,
  code: "5H",
  resetAt: NOW + 2 * HOUR + 10 * MIN,
  ...over,
});

const request = (service: AlertService, message: AlertMessage, url = "https://ntfy.sh/topic") =>
  webhookRequest({ service, url }, message, "42");
const body = (service: AlertService, message: AlertMessage) => JSON.parse(request(service, message).body);

describe("wording", () => {
  it("gives the number, the window and the reset time", () => {
    expect(messageText(composeAlert([event()], NOW))).toBe(
      "AI Usage Monitor: Claude at 92% of its 5-hour limit. Resets at 14:30, in 2 h 10 min.",
    );
  });

  it("has its own words for each kind", () => {
    const text = (over: Partial<AlertEvent>) => messageText(composeAlert([event(over)], NOW)).replace("AI Usage Monitor: ", "");
    expect(text({ kind: "warn", pct: 74, code: "W", resetAt: NOW + 52 * HOUR })).toBe(
      "Claude at 74% of its weekly limit. Resets at Thu 16:20, in 2 d 4 h.",
    );
    expect(text({ kind: "recover", pct: 12 })).toMatch(/^Claude recovered, now 12% of its 5-hour limit\./);
    expect(text({ kind: "reminder", pct: 96 })).toMatch(/^Claude still at 96% of its 5-hour limit\./);
    expect(text({ kind: "reset", was: 84, pct: 2 })).toBe(
      "Claude's 5-hour limit has reset. It was at 84% and is now at 2%. Next reset at 14:30, in 2 h 10 min.",
    );
    expect(text({ kind: "stale", lastOkAt: NOW - 14 * MIN, reason: "Sign in again" })).toBe("No readings from Claude for 14 min. Sign in again.");
    expect(text({ kind: "stale", lastOkAt: undefined })).toMatch(/^No readings from Claude yet\./);
    expect(text({ code: "BAL", amount: "$4.00 left", resetAt: undefined })).toBe("Claude at 92% of its balance used. $4.00 left.");
  });

  it("leaves out a reset time that is unknown or already past", () => {
    expect(messageText(composeAlert([event({ resetAt: undefined })], NOW))).toBe("AI Usage Monitor: Claude at 92% of its 5-hour limit.");
    expect(messageText(composeAlert([event({ resetAt: NOW - 1 })], NOW))).not.toContain("Resets");
  });

  it("puts several events in one message, worst level first in colour", () => {
    const message = composeAlert([event({ kind: "reset", was: 80, pct: 0 }), event({ feedId: "codex", label: "Codex", code: "W" })], NOW);
    expect(message.title).toBe("2 usage updates: Claude, Codex");
    expect(message.level).toBe("crit");
    expect(messageText(message).split("\n")).toHaveLength(3);
  });

  it("caps a long list and says how many are left", () => {
    const many = Array.from({ length: 14 }, (_, i) => event({ feedId: `f${i}`, label: `Feed ${i}` }));
    const lines = bodyLines(composeAlert(many, NOW));
    expect(lines).toHaveLength(11);
    expect(lines[10]).toBe("And 4 more on the dashboard.");
  });

  it("lists held alerts by time, with today's number where it differs", () => {
    const message = composeSummary([event({ at: NOW - HOUR, kind: "reset", was: 90, pct: 0 }), event({ at: NOW - 3 * HOUR })], NOW, false, () => 4);
    expect(message.title).toBe("2 alerts held during quiet hours");
    expect(bodyLines(message)).toEqual([
      "- 09:20: Claude at 92% of its 5-hour limit, now 4%.",
      "- 11:20: Claude's 5-hour limit has reset.",
    ]);
  });

  it("follows the 12-hour clock setting and names other days", () => {
    expect(clockTime(NOW, NOW, true)).toBe("12:20 PM");
    expect(clockTime(new Date(2026, 10, 3, 0, 5).getTime(), NOW, true)).toBe("12:05 AM");
    expect(clockTime(NOW + 24 * HOUR, NOW)).toBe("Wed 12:20");
    expect(clockTime(NOW + 20 * 24 * HOUR, NOW)).toBe("Mon 23 Nov 12:20");
  });

  it("writes durations people read", () => {
    expect([20_000, 5 * MIN, HOUR, 90 * MIN, 24 * HOUR, 75 * HOUR].map(duration)).toEqual([
      "under a minute",
      "5 min",
      "1 h",
      "1 h 30 min",
      "1 d",
      "3 d 3 h",
    ]);
  });
});

describe("text from outside", () => {
  it("is one clean line without links or direction tricks", () => {
    const nasty = `a\r\nX-Priority: 5${String.fromCharCode(0x202e, 0)}b  https://evil.example/x`;
    expect(cleanText(nasty)).toBe("a X-Priority: 5 b evil.example/x");
    expect(cleanText("x".repeat(80))).toHaveLength(48);
    expect(cleanText(undefined)).toBe("");
  });

  it("cannot ping, link or format in Discord", () => {
    const sent = body("discord", composeAlert([event({ label: "@everyone **[x](y)**" })], NOW));
    expect(sent.allowed_mentions).toEqual({ parse: [] });
    expect(sent.content).toContain("\\@everyone \\*\\*\\[x\\]\\(y\\)\\*\\*");
  });

  it("cannot mention or link in Slack", () => {
    const sent = body("slack", composeAlert([event({ label: "<!channel> & co" })], NOW));
    expect(sent.text).toContain("&lt;!channel&gt; &amp; co");
    expect(sent.blocks.map((b: { text?: { type: string } }) => b.text?.type ?? "plain_text")).toEqual(["plain_text", "plain_text", "plain_text"]);
  });

  it("stays plain text in Telegram", () => {
    const sent = body("telegram", composeAlert([event({ label: "<b>*x*" })], NOW));
    expect(sent).not.toHaveProperty("parse_mode");
    expect(sent.chat_id).toBe("42");
    expect(sent.text).toContain("<b>*x* at 92%");
  });
});

describe("webhookRequest", () => {
  const message = composeAlert([event()], NOW);

  it("every service gets the number, the window and the reset time", () => {
    for (const service of ["discord", "slack", "ntfy", "telegram", "googlechat", "json"] as const) {
      const { headers, body: raw } = request(service, message);
      const all = JSON.stringify(headers) + raw;
      expect(all, service).toContain("92%");
      expect(all, service).toContain("5-hour limit");
      expect(all, service).toContain("14:30");
    }
  });

  it("sends Discord a headline for the notification and an embed with the details", () => {
    const sent = body("discord", message);
    expect(sent.content).toBe("AI Usage Monitor: Claude at 92% of its 5-hour limit");
    expect(sent.embeds).toHaveLength(1);
    expect(sent.embeds[0]).toMatchObject({ description: "Resets at 14:30, in 2 h 10 min.", timestamp: new Date(NOW).toISOString() });
    // Nothing to add: no empty embed, which Discord refuses.
    expect(body("discord", composeAlert([event({ resetAt: undefined })], NOW)).embeds).toEqual([]);
  });

  it("sends ntfy a title, priority and tags as headers", () => {
    expect(request("ntfy", message)).toEqual({
      headers: {
        "content-type": "text/plain; charset=utf-8",
        title: "Claude at 92% of its 5-hour limit",
        priority: "4",
        tags: "rotating_light",
      },
      body: "Resets at 14:30, in 2 h 10 min.",
    });
  });

  it("encodes a title that is not ASCII, and leaves out what the address already sets", () => {
    const { headers } = request("ntfy", composeAlert([event({ label: "Café" })], NOW), "https://ntfy.sh/t?priority=2&tags=x");
    expect(headers.title).toMatch(/^=\?UTF-8\?B\?[A-Za-z0-9+/=]+\?=$/);
    expect(Buffer.from(headers.title.slice(10, -2), "base64").toString()).toContain("Café at 92%");
    expect(headers).not.toHaveProperty("priority");
    expect(headers).not.toHaveProperty("tags");
  });

  it("keeps `text` for generic JSON and adds structured events", () => {
    const sent = body("json", message);
    expect(sent.text).toBe(messageText(message));
    expect(sent.events).toEqual([
      expect.objectContaining({ kind: "crit", feed: "claude", percent: 92, window: "5H", resetsAt: new Date(NOW + 2 * HOUR + 10 * MIN).toISOString() }),
    ]);
  });

  it("sends Google Chat only the field it accepts", () => {
    expect(Object.keys(body("googlechat", message))).toEqual(["text"]);
  });

  it("stays inside every service's size limits", () => {
    const long = composeSummary(Array.from({ length: 50 }, (_, i) => event({ feedId: `f${i}`, label: "é".repeat(48), kind: "stale", reason: "r".repeat(200) })), NOW);
    expect(body("discord", long).content.length).toBeLessThanOrEqual(2000);
    expect(body("discord", long).embeds[0].description.length).toBeLessThanOrEqual(4096);
    expect(body("slack", long).blocks[1].text.text.length).toBeLessThanOrEqual(3000);
    expect(body("telegram", long).text.length).toBeLessThanOrEqual(4096);
    expect(Buffer.byteLength(request("ntfy", long).body)).toBeLessThanOrEqual(4096);
    const wide = composeAlert(Array.from({ length: 12 }, () => event({ label: "漢".repeat(48), kind: "stale", reason: "漢".repeat(200) })), NOW);
    expect(Buffer.byteLength(request("ntfy", wide).body)).toBeLessThanOrEqual(4096);
    expect(request("ntfy", wide).body).toMatch(/漢…$/);
  });

  it("labels a test as a test", () => {
    for (const service of ["discord", "slack", "ntfy", "telegram", "json"] as const) {
      const { headers, body: raw } = request(service, composeTest(NOW));
      expect(JSON.stringify(headers) + raw, service).toMatch(/Test message/);
    }
  });
});

describe("parseTarget", () => {
  const service = (url: string) => {
    const target = parseTarget(url);
    return "problem" in target ? target.problem : target.service;
  };

  it("recognises each service by its address", () => {
    expect(service("https://discord.com/api/webhooks/1/token")).toBe("discord");
    expect(service("https://canary.discord.com/api/v10/webhooks/1/token")).toBe("discord");
    expect(service("https://hooks.slack.com/services/T/B/X")).toBe("slack");
    expect(service("https://ntfy.sh/topic")).toBe("ntfy");
    expect(service("https://ntfy.example.com/topic")).toBe("ntfy");
    expect(service("https://chat.googleapis.com/v1/spaces/x/messages")).toBe("googlechat");
    expect(service("http://192.168.1.5:8123/api/webhook/abc")).toBe("json");
  });

  it("does not mistake a lookalike or another Discord page for a webhook", () => {
    expect(service("https://discord.com/channels/1")).toBe("json");
    expect(service("https://evildiscord.com/api/webhooks/1/x")).toBe("json");
    expect(service("https://discord.com.evil.example/api/webhooks/1/x")).toBe("json");
  });

  it("takes ntfy:// for a server whose name does not say so", () => {
    expect(parseTarget("ntfy://192.168.1.5:2586/alerts")).toMatchObject({ service: "ntfy", url: "http://192.168.1.5:2586/alerts" });
    expect(parseTarget("ntfys://push.example.com/alerts")).toMatchObject({ service: "ntfy", url: "https://push.example.com/alerts" });
  });

  it("moves a login out of the address, which fetch would refuse", () => {
    expect(parseTarget("https://me:p%40ss@ntfy.example.com/t")).toEqual({
      service: "ntfy",
      url: "https://ntfy.example.com/t",
      host: "ntfy.example.com",
      authorization: `Basic ${Buffer.from("me:p@ss").toString("base64")}`,
    });
  });

  it("explains what is wrong with an address", () => {
    expect(service("not a url")).toMatch(/complete web address/);
    expect(service("file:///etc/passwd")).toMatch(/Only https/);
    expect(service("https://ntfy.sh/")).toMatch(/topic/);
  });
});
