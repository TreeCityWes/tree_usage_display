import { describe, expect, it } from "vitest";
import { applyCollectorWindows, toDevicePayload, withoutClock } from "@/lib/quotas";
import { newSavedThemeId, parseSavedThemes, SAVED_THEMES_MAX } from "@/lib/saved-themes";
import { createDefaultStore, migrateStore } from "@/lib/seed";
import { alertPrefs, clockCode, nonDefault, DEFAULT_ALERT_PREFS, parseAlertPrefs, parseClock } from "@/lib/settings";
import { resolveTheme, screenTheme, THEME_ROLES, themeWireHex } from "@/lib/theme";
import type { SavedTheme, Store } from "@/lib/types";

const T0 = 1_700_000_000_000;

/** What the server sent before saved themes, programmes, clock preferences and feed order existed. */
const GOLDEN_DEFAULT =
  '{"i":8000,"t":"T","hdr":"TREECITY.DEV","a":0,"f":[{"id":"claude","n":"CLAUDE","u":"%","p":0,"lv":"ok","g":0,"pg":"S","wa":70,"ca":90,"w":[]},{"id":"claude-fable","n":"FABLE","u":"%","p":0,"lv":"ok","g":0,"pg":"S","wa":70,"ca":90,"w":[]},{"id":"codex","n":"CODEX","u":"%","p":0,"lv":"ok","g":0,"pg":"S","wa":70,"ca":90,"w":[]},{"id":"grok-sub","n":"SUPERGROK","u":"%","p":0,"lv":"ok","g":0,"pg":"S","wa":70,"ca":90,"w":[]},{"id":"antigravity","n":"AGY GEMINI","u":"%","p":0,"lv":"ok","g":0,"pg":"S","wa":70,"ca":90,"w":[]},{"id":"antigravity-3p","n":"AGY PARTNER","u":"%","p":0,"lv":"ok","g":0,"pg":"S","wa":70,"ca":90,"w":[]},{"id":"opencode","n":"OPENCODE","u":"%","p":0,"lv":"ok","g":0,"pg":"S","wa":70,"ca":90,"w":[]},{"id":"kimi","n":"KIMI CODE","u":"%","p":0,"lv":"ok","g":0,"pg":"S","wa":70,"ca":90,"w":[]}],"o":0,"dim":0,"demo":0,"th":"040A12 0A1A28 12344C 5F8AA8 BCE2FF 36FF9A 40B4FF FFB347 FF4D5E"}';
const GOLDEN_METERED =
  '{"i":8000,"t":"T","hdr":"TREECITY.DEV","a":2,"f":[{"id":"claude","n":"CLAUDE","u":"%","p":71,"lv":"warn","g":0,"pg":"S","wa":70,"ca":90,"w":[{"k":"5H","u":42,"l":100,"p":42,"lv":"ok","r":60},{"k":"W","u":71,"l":100,"p":71,"lv":"warn","r":600}]},{"id":"claude-fable","n":"FABLE","u":"%","p":20,"lv":"ok","g":0,"pg":"S","wa":70,"ca":90,"w":[{"k":"W","u":20,"l":100,"p":20,"lv":"ok","r":600}]},{"id":"cursor","n":"CURSOR PRO","u":"%","p":95,"lv":"crit","g":0,"pg":"S","wa":70,"ca":90,"w":[{"k":"M","u":95,"l":100,"p":95,"lv":"crit","r":15000}]},{"id":"openai","n":"OPENAI API","u":"usd","p":18,"lv":"ok","g":0,"pg":"A","wa":70,"ca":90,"pd":"$3.50","w":[{"k":"D","u":4,"l":20,"p":18,"lv":"ok","r":1440,"d":"$3.50"}]}],"o":0,"dim":0,"demo":0,"th":"040A12 0A1A28 12344C 5F8AA8 BCE2FF 36FF9A 40B4FF FFB347 FF4D5E"}';

const roles = (hex = "#102030") => Object.fromEntries(THEME_ROLES.map((r) => [r, hex])) as SavedTheme["roles"];
const theme = (id = "dusk", name = "Dusk"): SavedTheme => ({ id, name, roles: roles() });

function metered(): Store {
  let s = createDefaultStore(T0);
  s = applyCollectorWindows(s, "cursor", { week: { used: 95, resetAt: T0 + 9e8, code: "M" } }, T0);
  s = applyCollectorWindows(s, "claude", {
    hour: { used: 42.4, resetAt: T0 + 36e5, code: "5H" },
    week: { used: 71, resetAt: T0 + 36e6, code: "W" },
  }, T0);
  s = applyCollectorWindows(s, "claude-fable", { week: { used: 20, resetAt: T0 + 36e6, code: "W" } }, T0);
  return applyCollectorWindows(s, "openai", { day: { used: 3.5, resetAt: T0 + 86_400_000 } }, T0);
}
const CONFIGURED = new Set(["cursor", "claude", "claude-fable", "openai"] as const);
/** Without the forecast: `eta` is worded in the server's own time zone, and `em` and `ol` came with it later. */
const wire = (s: Store, configured?: Parameters<typeof toDevicePayload>[2]) => {
  const payload = withoutClock({ ...toDevicePayload(s, T0, configured), t: "T" });
  return JSON.stringify({ ...payload, f: payload.f.map((f) => ({ ...f, eta: undefined, em: undefined, ol: undefined })) });
};

describe("a default store's device payload", () => {
  it("is byte for byte what it was before the new settings", () => {
    expect(wire(createDefaultStore(T0))).toBe(GOLDEN_DEFAULT);
    expect(wire(metered(), CONFIGURED)).toBe(GOLDEN_METERED);
    expect(toDevicePayload(metered(), T0, CONFIGURED).f.map((f) => f.eta !== undefined)).toEqual([false, false, true, false]);
  });
});

describe("feed order", () => {
  const ids = (s: Store) => toDevicePayload(s, T0, CONFIGURED).f.map((f) => f.id);
  const arranged = (order: string[], patch: Partial<Store> = {}): Store => {
    const s = metered();
    const rank = (id: string) => (order.includes(id) ? order.indexOf(id) : 99);
    return { ...s, customOrder: true, feeds: s.feeds.slice().sort((a, b) => rank(a.id) - rank(b.id)), ...patch };
  };

  it("follows the user's order inside a page, API page still second", () => {
    expect(ids(metered())).toEqual(["claude", "claude-fable", "cursor", "openai"]);
    expect(ids(arranged(["openai", "cursor", "claude-fable", "claude"]))).toEqual(["cursor", "claude-fable", "claude", "openai"]);
  });

  it("keeps ghosts at the bottom of their page", () => {
    const s = arranged(["cursor", "claude-fable", "claude"]);
    s.feeds = s.feeds.map((f) => (f.id === "cursor" ? { ...f, ghost: true } : f));
    expect(ids(s)).toEqual(["claude-fable", "claude", "cursor", "openai"]);
  });
});

describe("clock preference", () => {
  it("maps to ck, and is omitted at the default", () => {
    expect(clockCode(undefined)).toBeUndefined();
    expect(clockCode({ h12: false, hideSeconds: false })).toBeUndefined();
    expect(clockCode({ h12: true })).toBe("12");
    expect(clockCode({ h12: true, hideSeconds: true })).toBe("12s");
    expect(clockCode({ hideSeconds: true })).toBe("24s");
  });

  it("leaves t in the format shipped firmware parses", () => {
    const payload = toDevicePayload({ ...createDefaultStore(T0), clock: { h12: true, hideSeconds: true } }, T0);
    expect(payload.ck).toBe("12s");
    expect(payload.t).toMatch(/^\d{2}:\d{2}:\d{2}$/);
  });
});

describe("preferences", () => {
  it("default to what the monitor already does", () => {
    expect(alertPrefs({})).toEqual({
      telegramWeekly: false, telegramMorning: false, telegramEvening: false, telegramForecast: false,
      onWarn: false, onCrit: true, onRecover: true, onReset: false, onStale: false, quietHours: false, reminderMin: 0,
    });
    expect(alertPrefs({ alertPrefs: { onCrit: false } })).toMatchObject({ onCrit: false, onRecover: true });
    expect(nonDefault({ onCrit: true, onWarn: false }, DEFAULT_ALERT_PREFS)).toBeUndefined();
  });

  it("reject unknown members, wrong types and out-of-range reminders", () => {
    expect(() => parseClock({ h12: "yes" })).toThrow(/clock\.h12 must be true or false/);
    expect(() => parseClock({ h24: true })).toThrow(/unknown field "h24"/);
    expect(() => parseClock([])).toThrow(/must be an object/);
    for (const reminderMin of [-1, 4, 5.5, 1441, "10", null]) {
      expect(() => parseAlertPrefs({ reminderMin }), String(reminderMin)).toThrow(/reminderMin/);
    }
    for (const reminderMin of [0, 5, 1440]) expect(parseAlertPrefs({ reminderMin })).toEqual({ reminderMin });
  });
});

describe("saved themes", () => {
  it("resolve by saved:<id> and paint on every face", () => {
    const s: Store = { ...createDefaultStore(T0), theme: "saved:dusk", savedThemes: [theme()] };
    expect(resolveTheme(s)).toMatchObject({ key: "saved:dusk", name: "Dusk", bg: "#102030" });
    expect(screenTheme(s, "halo")).toEqual(resolveTheme(s));
    expect(toDevicePayload(s, T0).th).toBe(Array(9).fill("102030").join(" "));
  });

  it("fall back to the default palette when the theme is gone", () => {
    const s: Store = { ...createDefaultStore(T0), theme: "saved:gone" };
    expect(themeWireHex(resolveTheme(s))).toBe(themeWireHex(resolveTheme({})));
  });

  it("are validated in full", () => {
    expect(parseSavedThemes([{ ...theme(), name: "  Dusk ", roles: roles("#AABBCC") }])).toEqual([
      { id: "dusk", name: "Dusk", roles: roles("#aabbcc") },
    ]);
    const missing: Record<string, string> = roles();
    delete missing.crit;
    const bad: [unknown, RegExp][] = [
      [{}, /must be a list/],
      [Array.from({ length: SAVED_THEMES_MAX + 1 }, (_, i) => theme(`t${i}`)), /at most 24/],
      [[theme(), theme()], /used twice/],
      [[theme("Bad Id")], /id must be/],
      [[theme("a", " ")], /name must be/],
      [[theme("a", "x".repeat(25))], /name must be/],
      [[{ ...theme(), roles: missing }], /roles\.crit/],
      [[{ ...theme(), roles: { ...roles(), bg: "red" } }], /roles\.bg/],
      [[{ ...theme(), roles: { ...roles(), extra: "#000000" } }], /unknown field "extra"/],
      [[{ ...theme(), note: "x" }], /unknown field "note"/],
    ];
    for (const [value, message] of bad) expect(() => parseSavedThemes(value)).toThrow(message);
  });

  it("get readable, unused ids", () => {
    expect(newSavedThemeId("Late Night!", [])).toBe("late-night");
    expect(newSavedThemeId("Dusk", [theme()])).toBe("dusk-2");
    expect(newSavedThemeId("★", [])).toBe("theme");
  });
});

describe("migrateStore", () => {
  it("drops settings in a shape it cannot use and keeps sound ones", () => {
    const broken = {
      ...createDefaultStore(T0),
      theme: "saved:dusk",
      savedThemes: [{ id: "dusk", name: "Dusk" }],
      programme: { mode: "rotate", everyMin: 0, items: [] },
      clock: { h12: true },
      alertPrefs: "loud",
    } as unknown as Store;
    const fixed = migrateStore(broken, T0);
    expect(fixed.savedThemes).toBeUndefined();
    expect(fixed.programme).toBeUndefined();
    expect(fixed.alertPrefs).toBeUndefined();
    expect(fixed.theme).toBeUndefined();
    expect(fixed.clock).toEqual({ h12: true });
    expect(() => toDevicePayload(fixed, T0)).not.toThrow();
  });

  it("returns a sound store untouched", () => {
    const s: Store = { ...createDefaultStore(T0), theme: "saved:dusk", savedThemes: [theme()], clock: { h12: true } };
    expect(migrateStore(s, T0)).toBe(s);
  });
});
