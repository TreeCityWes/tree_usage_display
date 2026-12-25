import { describe, expect, it } from "vitest";
import { checkCredential } from "@/components/settings/feeds/credential-check";
import { FEED_TEMPLATES, ingestSnippet, limitsFor } from "@/components/settings/feeds/manual";
import { dropIndex, fullOrder, moveItem, screenOrder, stepAside } from "@/components/settings/feeds/order";
import { rowOnDevice } from "@/components/settings/feeds/preview";
import { feedStatus, inUse } from "@/components/settings/feeds/status";
import { FLAG_SECRET_KEYS, guideFor, matchesSearch, PROVIDER_GUIDES, RESTORABLE_SOURCES } from "@/components/settings/providers";
import { applyCollectorWindows, toSnapshot } from "@/lib/quotas";
import { SECRET_FIELDS } from "@/lib/secrets";
import { createDefaultStore, DEFAULT_FEEDS } from "@/lib/seed";
import type { CollectorProviderStatus, FeedSource, Store } from "@/lib/types";

const now = Date.UTC(2026, 11, 24, 12);
const HOUR = 3_600_000;

describe("the settings list has the screens' order", () => {
  const roster = (store: Store, sources: FeedSource[], custom: boolean) => {
    const snapshot = toSnapshot(store, now, new Set(sources));
    const feeds = store.feeds
      .filter((feed) => sources.includes(feed.source as FeedSource))
      .map((feed) => {
        const windows = snapshot.feeds.find((f) => f.id === feed.id)!.windows;
        return {
          id: feed.id,
          group: feed.group ?? "sub",
          ghost: feed.ghost === true,
          unit: feed.unit,
          source: feed.source as string,
          longWindowOnly: !windows.hour.metered && !windows.day.metered && windows.week.metered,
        };
      });
    return { settings: screenOrder(feeds, custom).map((f) => f.id), device: snapshot.device.f.map((f) => f.id) };
  };
  const long = { week: { used: 40, resetAt: now + 50 * HOUR } };
  const short = { hour: { used: 10, resetAt: now + HOUR, code: "5H" }, ...long };
  const sources: FeedSource[] = ["cursor", "claude", "openai", "codex", "claude-fable", "zai", "antigravity", "antigravity-3p"];
  const filled = () => {
    let store: Store = { ...createDefaultStore(now), demo: false };
    for (const source of sources) {
      const longOnly = ["cursor", "codex", "claude-fable", "openai", "antigravity-3p"].includes(source);
      store = applyCollectorWindows(store, source, longOnly ? long : short, now);
    }
    return store;
  };

  it("in the automatic order, with a dimmed feed", () => {
    const store = filled();
    store.feeds = store.feeds.map((feed) => ({ ...feed, ghost: feed.source === "zai" }));
    const { settings, device } = roster(store, sources, false);
    expect(device).toHaveLength(sources.length);
    expect(settings).toEqual(device);
    expect(settings.indexOf("claude-fable")).toBe(settings.indexOf("claude") + 1);
  });

  it("in the user's own order", () => {
    const store = filled();
    store.customOrder = true;
    store.feeds = store.feeds.slice().reverse().map((feed) => ({ ...feed, ghost: feed.source === "codex" }));
    const { settings, device } = roster(store, sources, true);
    expect(device).toHaveLength(sources.length);
    expect(settings).toEqual(device);
  });
});

describe("rearranging", () => {
  it("moves one item and ignores moves off the ends", () => {
    expect(moveItem(["a", "b", "c"], 0, 2)).toEqual(["b", "c", "a"]);
    expect(moveItem(["a", "b", "c"], 2, 0)).toEqual(["c", "a", "b"]);
    expect(moveItem(["a", "b"], 0, -1)).toEqual(["a", "b"]);
    expect(moveItem(["a", "b"], 1, 2)).toEqual(["a", "b"]);
  });

  it("saves every feed once, and unlisted ones keep their places", () => {
    expect(fullOrder(["a", "x", "b", "y", "c"], ["c", "a", "b"])).toEqual(["c", "x", "a", "y", "b"]);
    expect(fullOrder(["a", "b"], ["b", "deleted", "a"])).toEqual(["b", "a"]);
  });

  it("drops a row past those whose middle it has crossed", () => {
    const rows = [
      { top: 0, height: 60 },
      { top: 60, height: 60 },
      { top: 120, height: 300 },
    ];
    expect(dropIndex(rows, 0, 0)).toBe(0);
    expect(dropIndex(rows, 0, 59)).toBe(0);
    expect(dropIndex(rows, 0, 61)).toBe(1);
    // The open row is tall, so its middle is far down.
    expect(dropIndex(rows, 0, 200)).toBe(1);
    expect(dropIndex(rows, 0, 500)).toBe(2);
    expect(dropIndex(rows, 2, -400)).toBe(0);
  });

  it("moves only the rows in between aside", () => {
    expect([0, 1, 2, 3].map((i) => stepAside(i, 0, 2, 60))).toEqual([0, -60, -60, 0]);
    expect([0, 1, 2, 3].map((i) => stepAside(i, 3, 1, 60))).toEqual([0, 60, 60, 0]);
  });
});

describe("checking a pasted credential", () => {
  const verdict = (field: string, raw: string) => checkCredential(field, raw).verdict;

  it("accepts the usual shapes", () => {
    for (const [field, value] of [
      ["OPENAI_ADMIN_KEY", "sk-admin-abc123"],
      ["ANTHROPIC_ADMIN_KEY", "sk-ant-admin01-abc123"],
      ["MOONSHOT_API_KEY", "sk-kimi-abc123"],
      ["MOONSHOT_PLATFORM_KEY", "sk-abc123"],
      ["OPENCODE_API_KEY", "oc_sk_abc123"],
      ["XAI_MANAGEMENT_KEY", "xai-token-abc123"],
      ["XAI_TEAM_ID", "01234567-89ab-cdef-0123-456789abcdef"],
      ["CURSOR_COOKIE", "user_01ABC%3A%3Aabc123"],
      ["CURSOR_USER_ID", "user_01ABC"],
      ["COPILOT_USAGE_TOKEN", "github_pat_abc123"],
      ["OPENROUTER_API_KEY", "sk-or-v1-abc123"],
      ["DEEPSEEK_API_KEY", "sk-abc123"],
      ["ELEVENLABS_API_KEY", "sk_0123abc"],
      ["ZAI_API_KEY", "0123abc.def"],
      ["OLLAMA_API_KEY", "0123abc.def"],
    ]) {
      expect([field, checkCredential(field, value)]).toEqual([field, { value, cleaned: false, verdict: "ok" }]);
    }
  });

  it("recognises a key for something else", () => {
    for (const [field, value, says] of [
      ["OPENAI_ADMIN_KEY", "sk-proj-abc123", /admin key/],
      ["OPENAI_ADMIN_KEY", "sk-ant-admin01-abc123", /Anthropic/],
      ["ANTHROPIC_ADMIN_KEY", "sk-ant-api03-abc123", /admin key/],
      ["ANTHROPIC_ADMIN_KEY", "sk-ant-oat01-abc123", /login token/],
      ["MOONSHOT_API_KEY", "sk-abc123", /Kimi API/],
      ["MOONSHOT_PLATFORM_KEY", "sk-kimi-abc123", /Kimi Code/],
      ["XAI_MANAGEMENT_KEY", "xai-abc123", /management key/],
      ["COPILOT_USAGE_TOKEN", "ghp_abc123", /fine-grained/],
      ["OLLAMA_API_KEY", "sk-or-v1-abc123", /OpenRouter/],
    ] as const) {
      const check = checkCredential(field, value);
      expect([field, check.verdict]).toEqual([field, "wrong"]);
      expect(check.message).toMatch(says);
    }
  });

  it("removes what was copied around the value", () => {
    for (const raw of [" sk-admin-abc123\n", '"sk-admin-abc123"', "OPENAI_ADMIN_KEY=sk-admin-abc123", "export OPENAI_ADMIN_KEY='sk-admin-abc123'", "Authorization: Bearer sk-admin-abc123"]) {
      expect(checkCredential("OPENAI_ADMIN_KEY", raw)).toMatchObject({ value: "sk-admin-abc123", verdict: "ok" });
    }
    expect(checkCredential("CURSOR_COOKIE", "a=1; WorkosCursorSessionToken=user_01A::xyz; Path=/")).toMatchObject({ value: "user_01A::xyz", verdict: "ok" });
    const id = "01234567-89ab-cdef-0123-456789abcdef";
    expect(checkCredential("XAI_TEAM_ID", `https://console.x.ai/team/${id}/settings`)).toMatchObject({ value: id, cleaned: true, verdict: "ok" });
  });

  it("catches shortened values, spaces and web addresses", () => {
    for (const raw of ["sk-admin-…abcd", "sk-admin-****abcd", "sk-admin-...abcd", "sk-admin-abc 123", "https://platform.openai.com/keys"]) {
      expect([raw, verdict("OPENAI_ADMIN_KEY", raw)]).toEqual([raw, "wrong"]);
    }
  });

  it("only doubts a shape it does not know, and never refuses it", () => {
    expect(checkCredential("OPENAI_ADMIN_KEY", "abc123")).toMatchObject({ value: "abc123", verdict: "unsure" });
    expect(verdict("OPENAI_ADMIN_KEY", "   ")).toBe("empty");
    expect(verdict("SOME_NEW_FIELD", "anything")).toBe("ok");
  });

  it("never repeats the value in a message", () => {
    const secret = "Zq9Xw7";
    for (const { key } of SECRET_FIELDS) {
      for (const prefix of ["", "sk-", "sk-proj-", "sk-ant-api03-", "xai-", "ghp_", "https://a.b/", "a b "]) {
        expect(checkCredential(key, prefix + secret).message ?? "").not.toContain(secret);
      }
    }
  });
});

describe("provider guides", () => {
  it("cover every feed, once", () => {
    expect(PROVIDER_GUIDES.flatMap((guide) => guide.sources as string[]).sort()).toEqual([...RESTORABLE_SOURCES].sort());
  });

  it("ask only for values the server stores", () => {
    const known = new Set(SECRET_FIELDS.map((field) => field.key));
    for (const guide of PROVIDER_GUIDES) {
      for (const field of guide.fields) expect([field.key, known.has(field.key)]).toEqual([field.key, true]);
      expect(guide.access === "key" ? guide.fields.length > 0 : FLAG_SECRET_KEYS.includes(guide.flag!)).toBe(true);
    }
  });

  it("are found by name and by what people call them", () => {
    const found = (query: string) => PROVIDER_GUIDES.filter((g) => matchesSearch(query, g.name, g.brief, g.search)).map((g) => g.key);
    expect(found("chatgpt")).toContain("codex");
    expect(found("GEMINI")).toContain("antigravity");
    expect(found("nothing like this")).toEqual([]);
    expect(found("")).toHaveLength(PROVIDER_GUIDES.length);
  });
});

describe("feeds you count yourself", () => {
  it("turn one amount into hour, day and week limits that do not fill early", () => {
    expect(limitsFor(10, "hour")).toEqual({ hour: 10, day: 240, week: 1680 });
    expect(limitsFor(1000, "day")).toEqual({ hour: 1000, day: 1000, week: 7000 });
    expect(limitsFor(300, "week")).toEqual({ hour: 300, day: 300, week: 300 });
    expect(limitsFor(2000, "month")).toEqual({ hour: 467, day: 467, week: 467 });
    expect(limitsFor(0.001, "month").week).toBeGreaterThan(0);
  });

  it("have templates whose names fit the display", () => {
    for (const template of FEED_TEMPLATES) expect(template.short.length).toBeLessThanOrEqual(18);
  });

  it("have snippets that name the feed and hold no token", () => {
    for (const language of ["curl", "powershell", "node"] as const) {
      const text = ingestSnippet(language, "https://usage.example", "build-minutes");
      expect(text).toContain("https://usage.example/api/ingest");
      expect(text).toContain("build-minutes");
      expect(text).toMatch(/\$QUOTA_TOKEN|\$env:QUOTA_TOKEN|process\.env\.QUOTA_TOKEN/);
    }
  });
});

describe("the row on the small display", () => {
  const feed = { id: "x", short: "OLD", group: "sub" as const, ghost: false, unit: "%", warnAt: 70, critAt: 90 };

  it("shows the typed name in capitals, or the old one when blank", () => {
    expect(rowOnDevice(feed, "Work", null)).toMatchObject({ drawn: "WORK", wanted: "WORK", unprintable: false });
    expect(rowOnDevice(feed, "  ", null).wanted).toBe("OLD");
  });

  it("says when a name is cut or has letters the font lacks", () => {
    const long = rowOnDevice(feed, "MMMMMMMMMMMMMMMMMM", null);
    expect(long.drawn).not.toBe(long.wanted);
    expect(rowOnDevice(feed, "Büro", null).unprintable).toBe(true);
  });
});

describe("feed status", () => {
  const feed = { enabled: true, source: "codex", ghost: false } as const;
  const health = (over: Partial<CollectorProviderStatus>) => ({ id: "codex", label: "Codex", state: "ok", code: "ok", title: "Codex is working", ...over }) as CollectorProviderStatus;
  const status = (over: Partial<Parameters<typeof feedStatus>[1]> = {}, f: Parameters<typeof feedStatus>[0] = feed) =>
    feedStatus(f, { configured: true, health: undefined, reading: undefined, now, ...over });

  it("says in one line whether it reports", () => {
    expect(status({ health: health({ lastOkAt: now - 5_000 }) })).toMatchObject({ state: "ok", text: "Working, read just now" });
    expect(status()).toMatchObject({ state: "stale", attention: false });
    expect(status({ health: health({ state: "error", code: "login-expired", title: "Codex is not signed in on this server", checkedAt: now }) })).toMatchObject({
      state: "warn",
      text: "Codex is not signed in on this server",
      attention: true,
    });
    expect(status({ configured: false })).toMatchObject({ state: "warn", attention: true });
    expect(status({}, { ...feed, enabled: false }).state).toBe("off");
    expect(status({ configured: false }, { ...feed, source: "manual" }).state).toBe("ok");
  });

  it("credits the computer that reported, and names a missing agy", () => {
    const agy = { ...feed, source: "antigravity" };
    expect(status({ reading: { checkedAt: now, from: "Office PC" } }, agy).text).toBe("Read just now by Office PC");
    expect(status({ configured: false }, agy).text).toMatch(/agy is not installed/);
  });
});

describe("what counts as tracked", () => {
  const set = { set: true, hint: "", source: "file" as const };
  it("is what reports, or what the user has begun to set up", () => {
    expect(inUse("manual", undefined, [], {})).toBe(true);
    expect(inUse("codex", guideFor("codex"), ["codex"], {})).toBe(true);
    expect(inUse("cursor", guideFor("cursor"), [], {})).toBe(false);
    expect(inUse("grok", guideFor("grok"), [], { XAI_TEAM_ID: set })).toBe(true);
    // An optional value alone starts nothing.
    expect(inUse("cursor", guideFor("cursor"), [], { CURSOR_USER_ID: set })).toBe(false);
  });

  it("leaves a fresh install's list empty", () => {
    expect(DEFAULT_FEEDS.filter((feed) => inUse(feed.source!, guideFor(feed.source!), [], {}))).toEqual([]);
  });
});
