import { describe, expect, it } from "vitest";
import { chromeSpec } from "@/components/phone-chrome";
import { clockFace } from "@/lib/clock";
import { contrastRatio } from "@/lib/contrast";
import {
  cleanLook,
  defaultTheme,
  lookFromQuery,
  lookFromStorage,
  lookToStorage,
  mergeLooks,
  pageList,
  resolveLook,
  ROTATE_MAX_S,
  ROTATE_MIN_S,
  selectFeeds,
  SERVER_THEME,
  stepPage,
  swipeStep,
} from "@/lib/phone-look";
import { ageWords, packReading, READING_MAX_AGE_MS, unpackReading } from "@/lib/phone-reading";
import { COLORWAYS, faceColorways, findThemePreset, screenTheme, THEME_PRESETS, themeWireHex, type ThemeSpec } from "@/lib/theme";
import type { DeviceFeed, DevicePayload } from "@/lib/types";

const feed = (id: string, extra: Partial<DeviceFeed> = {}): DeviceFeed => ({
  id,
  n: id.toUpperCase(),
  u: "%",
  p: 40,
  lv: "ok",
  g: 0,
  w: [{ k: "W", u: 40, l: 100, p: 40, lv: "ok", r: 600 }],
  ...extra,
});
const wire = (key: string) => themeWireHex(findThemePreset(key) as ThemeSpec);
const server = (fc?: string, theme = "phosphor") => ({ ...(fc ? { fc } : {}), th: wire(theme) });

describe("a phone's look in the address", () => {
  it("reads every option", () => {
    expect(lookFromQuery("?face=halo&theme=halo-acid&feeds=claude,Codex-2&rotate=20&chrome=off")).toEqual({
      face: "halo",
      theme: "halo-acid",
      feeds: ["claude", "Codex-2"],
      rotate: 20,
      chrome: "off",
    });
    expect(lookFromQuery("")).toEqual({});
    expect(lookFromQuery("?rotate=off&theme=server")).toEqual({ rotate: 0, theme: "server" });
  });

  it("ignores what it does not know, and keeps the rotation within reason", () => {
    expect(lookFromQuery("?face=hallo&theme=nope&feeds=,,&rotate=soon&chrome=maybe")).toEqual({});
    expect(lookFromQuery("?rotate=1").rotate).toBe(ROTATE_MIN_S);
    expect(lookFromQuery("?rotate=999999").rotate).toBe(ROTATE_MAX_S);
    expect(lookFromQuery("?rotate=-5")).toEqual({});
    expect(lookFromQuery("?feeds=a,a,b,c,d,e,f,g,h,i").feeds).toHaveLength(8);
  });
});

describe("a phone's own look", () => {
  it("survives storage, and is nothing at all when it follows the server", () => {
    const look = { face: "tessera", theme: "tessera-riso", rotate: 30 };
    expect(lookFromStorage(lookToStorage(look))).toEqual(look);
    expect(lookToStorage({ face: undefined, theme: undefined })).toBeNull();
    for (const bad of [null, "", "{", "[]", "7", '{"face":3,"feeds":"x"}']) expect(lookFromStorage(bad)).toEqual({});
    expect(cleanLook({ feeds: [1, "", "x".repeat(99), "ok"] })).toEqual({ feeds: ["ok"] });
  });

  it("lets the address win, without giving its face another face's palette", () => {
    const stored = { face: "halo", theme: "halo-acid", rotate: 30 };
    expect(mergeLooks(stored, { face: "flood" })).toEqual({ face: "flood", rotate: 30 });
    expect(mergeLooks(stored, { face: "halo" })).toEqual(stored);
    expect(mergeLooks(stored, { theme: "amber" })).toEqual({ ...stored, theme: "amber" });
  });
});

describe("resolving the look", () => {
  it("is the server's look when the phone has none", () => {
    const look = resolveLook({}, server("meridian", "meridian-bone"));
    expect(look).toMatchObject({ face: "meridian", theme: SERVER_THEME });
    expect(themeWireHex(look.spec)).toBe(wire("meridian-bone"));
    expect(resolveLook({}, null).face).toBe("classic");
  });

  it("prefers the phone's palette on the wire over the desk display's", () => {
    const look = resolveLook({}, { fc: "halo", th: wire("amber"), ph: wire("halo-dusk") });
    expect(themeWireHex(look.spec)).toBe(wire("halo-dusk"));
  });

  it("gives a face named alone its own first colorway, or the server's palette if it is the server's face", () => {
    expect(resolveLook({ face: "tessera" }, server()).theme).toBe(faceColorways("tessera")[0].key);
    expect(resolveLook({ face: "tessera" }, server("tessera", "amber")).theme).toBe(SERVER_THEME);
    // Classic has no colorways of its own.
    expect(defaultTheme("classic", server("halo", "halo-acid"))).toBe(SERVER_THEME);
  });

  it("never paints an ink-on-panel palette on a face that writes on the background", () => {
    const ink = COLORWAYS.filter((c) => c.inkOnPanel);
    expect(ink.length).toBeGreaterThan(0);
    for (const c of ink) {
      const own = server(c.face, c.key);
      for (const look of [resolveLook({ face: "halo", theme: SERVER_THEME }, own), resolveLook({ face: "halo", theme: c.key }, own)]) {
        expect(themeWireHex(look.spec), c.key).toBe(themeWireHex(screenTheme({ theme: c.key }, "halo")));
        expect(contrastRatio(look.spec.text, look.spec.bg), c.key).toBeGreaterThan(4.5);
      }
    }
  });

  it("writes the header and footer in something that reads on every palette", () => {
    for (const spec of [...THEME_PRESETS, ...COLORWAYS]) {
      const chrome = chromeSpec(spec);
      expect(contrastRatio(chrome.text, chrome.bg), spec.key).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(chrome.text, chrome.panel), spec.key).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe("the plans on this phone", () => {
  const roster = [feed("claude"), feed("codex"), feed("grok")];
  it("follows the phone's order, and shows everything rather than nothing", () => {
    expect(selectFeeds(roster, ["grok", "claude", "gone"]).map((f) => f.id)).toEqual(["grok", "claude"]);
    expect(selectFeeds(roster, ["gone"])).toBe(roster);
    expect(selectFeeds(roster, undefined)).toBe(roster);
  });

  it("pages from all plans to each one and round again", () => {
    const pages = pageList(roster);
    expect(pages).toEqual([null, "claude", "codex", "grok"]);
    expect(stepPage(pages, null, 1)).toBe("claude");
    expect(stepPage(pages, "grok", 1)).toBeNull();
    expect(stepPage(pages, null, -1)).toBe("grok");
    expect(stepPage(pages, "left the roster", 1)).toBe("claude");
    expect(pageList([feed("one")])).toEqual([null]);
  });

  it("tells a swipe from a tap, a scroll and a wobble", () => {
    expect(swipeStep(-90, 5, 300)).toBe(1);
    expect(swipeStep(90, 5, 300)).toBe(-1);
    expect(swipeStep(-30, 4, 50)).toBe(1); // a flick
    expect(swipeStep(-30, 4, 400)).toBe(0);
    expect(swipeStep(-70, 60, 200)).toBe(0);
    expect(swipeStep(0, 0, 80)).toBe(0);
  });
});

describe("the last reading", () => {
  const payload: DevicePayload = { i: 8000, t: "23:50:00", e: 5, do: 9, hdr: "X", a: 2, f: [feed("claude")], dim: 1, demo: 0 };
  const at = 1_800_000_000_000;

  it("comes back with its own time, and the clock moved on past midnight", () => {
    const back = unpackReading(packReading(payload, at), at + 25 * 60_000);
    expect(back?.at).toBe(at);
    expect(back?.readAt).toBe("23:50:00");
    // Not live: no alerts, no quiet hours, no demo clock to follow.
    expect(back?.payload).toMatchObject({ t: "00:15:00", a: 0, dim: 0, demo: 0 });
    expect(back?.payload).not.toHaveProperty("e");
    expect(back?.payload).not.toHaveProperty("do");
  });

  it("keeps no sample numbers, and nothing old, broken or from the future", () => {
    expect(packReading({ ...payload, demo: 1 }, at)).toBeNull();
    expect(packReading({ ...payload, f: [] }, at)).toBeNull();
    const text = packReading(payload, at);
    expect(unpackReading(text, at + READING_MAX_AGE_MS + 1)).toBeNull();
    expect(unpackReading(text, at - 1)).toBeNull();
    for (const bad of [null, "", "{", "null", "{}", JSON.stringify({ at, payload: { ...payload, f: [{ id: "x" }] } })]) {
      expect(unpackReading(bad, at)).toBeNull();
    }
  });

  it("says how old it is", () => {
    expect(ageWords(20_000)).toBe("under a minute");
    expect(ageWords(25 * 60_000)).toBe("25 min");
    expect(ageWords(120 * 60_000)).toBe("2 h");
    expect(ageWords(190 * 60_000)).toBe("3 h 10 min");
  });
});

describe("clock formats", () => {
  it("prints the four settings, and never seconds where there is no room", () => {
    expect(clockFace("15:04:05")).toEqual({ text: "15:04:05", suffix: "" });
    expect(clockFace("15:04:05", "24s").text).toBe("15:04");
    expect(clockFace("15:04:05", "12")).toEqual({ text: "3:04:05", suffix: "PM" });
    expect(clockFace("00:04:05", "12s")).toEqual({ text: "12:04", suffix: "AM" });
    expect(clockFace("12:00:00", "12", true)).toEqual({ text: "12:00", suffix: "PM" });
    expect(clockFace("--:--:--", "12")).toEqual({ text: "--:--:--", suffix: "" });
  });
});
