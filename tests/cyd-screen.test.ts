/**
 * The web twin's screens outside the roster, against the tables the firmware's host tests print (cyd_touch_test.cpp,
 * cyd_link_test.cpp), and LcdScreen drawn from them.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DeviceBezel } from "@/components/device-bezel";
import { LcdScreen } from "@/components/lcd-screen";
import {
  contentBottom,
  cydTouchRow,
  cydTouchScreen,
  detailView,
  footerLeft,
  footerView,
  HELP_LINE_H,
  helpBox,
  LINK_CAUSES,
  linkHelp,
  linkTitle,
  linkWord,
  panelClock,
  screenAtTap,
  stateHelp,
  wrapTft,
} from "@/lib/cyd-screen";
import { tftWidth } from "@/lib/roster-layout";
import type { DeviceFeed, DevicePayload, DeviceWindow } from "@/lib/types";

const golden = (name: string) => readFileSync(path.join(__dirname, "../firmware/tests/golden", name), "utf8").trimEnd().split("\n").slice(1);
const range = (n: number) => Array.from({ length: n }, (_, i) => i);

const win = (k: string, p: number, r?: number, more: Partial<DeviceWindow> = {}): DeviceWindow => ({ k, u: p, l: 100, p, lv: p >= 90 ? "crit" : p >= 70 ? "warn" : "ok", r, ...more }) as DeviceWindow;
const feed = (n: string, w: DeviceWindow[], more: Partial<DeviceFeed> = {}): DeviceFeed => ({ id: n.toLowerCase(), n, u: "msgs", p: Math.max(0, ...w.map((x) => x.p)), lv: "ok", g: 0, w, ...more });
const payload = (f: DeviceFeed[], more: Partial<DevicePayload> = {}): DevicePayload => ({ i: 8000, t: "14:05:09", hdr: "USAGE", a: 0, f, o: 0, dim: 0, demo: 0, ...more });
const three = [feed("CLAUDE", [win("5H", 40, 90), win("W", 93, 4000)]), feed("CODEX", [win("W", 20, 100)]), feed("GROK", [win("W", 5, 100)])];

describe("golden tables shared with the firmware", () => {
  it("opens the same screen for every tap (touch.txt)", () => {
    const lines: string[] = [];
    for (const h of [320, 240])
      for (const n of range(9))
        for (const screen of range(n + 1)) {
          if (n === 1 && screen === 0) continue;
          const taps = range(Math.ceil((h - 4) / 13)).map((i) => {
            const y = 4 + i * 13;
            return cydTouchScreen(screen, n, y, h, screen ? -1 : cydTouchRow(y, h, n));
          });
          lines.push(`${h === 240 ? "land" : "port"} n${n} s${screen}: ${taps.join(" ")}`);
        }
    expect(lines).toEqual(golden("touch.txt"));
  });

  it("explains a lost link in the same words and lines (link.txt)", () => {
    const http = [0, 0, -1, 401, 404, 502, -99];
    const lines: string[] = [];
    for (const land of [false, true])
      for (const where of ["192.168.1.50:43127", "usage-monitor.a-long-tailnet-name.ts.net:443"])
        LINK_CAUSES.forEach((cause, i) => {
          const box = helpBox(land);
          const text = wrapTft(linkHelp(cause, "Treehouse Guest", where, http[i]), box.w, box.lines);
          lines.push(`${land ? "land" : "port"} ${linkTitle(cause)} | ${linkWord(cause)} | ${footerLeft(cause, false, false)}`, ...text.map((l) => `  ${l}`));
          expect(box.y + (text.length + 1) * HELP_LINE_H + 1).toBeLessThanOrEqual(contentBottom(land ? 240 : 320));
        });
    expect(lines).toEqual(golden("link.txt"));
  });
});

describe("the panel's rules in the twin", () => {
  it("opens the feed under the finger, and goes home from the top of its page", () => {
    const p = payload(three);
    expect(screenAtTap(p, 0, 100, 60)).toBe(1);
    expect(screenAtTap(p, 0, 100, 250)).toBe(3);
    expect(screenAtTap(p, 0, 100, 315)).toBe(1);
    expect(screenAtTap(p, 2, 100, 10)).toBe(0);
    expect(screenAtTap(p, 2, 100, 160)).toBe(3);
    expect(screenAtTap(payload(three.slice(0, 1)), 1, 100, 10)).toBe(1);
    // A face's grid: three feeds sit two and one.
    const face = payload(three, { fc: "flood" });
    expect([screenAtTap(face, 0, 60, 60), screenAtTap(face, 0, 200, 60), screenAtTap(face, 0, 60, 250)]).toEqual([1, 2, 3]);
  });

  it("prints the clock as `ck` asks", () => {
    expect(panelClock("14:05:09", undefined)).toBe("14:05:09");
    expect(panelClock("14:05:09", "24s")).toBe("14:05");
    expect(panelClock("14:05:09", "12")).toBe("2:05:09 PM");
    expect(panelClock("00:05:09", "12s")).toBe("12:05 AM");
    expect(panelClock("23:59:59", "12", 1000)).toBe("12:00:00 AM");
    expect(panelClock("14:05:09", undefined, 0, false)).toBe("14:05");
    expect(panelClock(undefined, undefined)).toBe("--:--:--");
    expect(panelClock(undefined, "12s")).toBe("--:--");
  });

  it("gives the footer to a lost link, then to stale data, then to alerts", () => {
    expect(footerView(payload(three), false, "")).toMatchObject({ pips: 4, text: "NOMINAL", ink: "dim" });
    expect(footerView(payload(three, { a: 2 }), false, "")).toMatchObject({ text: "2 ALERTS", ink: "warn" });
    expect(footerView(payload(three), true, "14:05")).toMatchObject({ pips: 0, text: "LINK LOST 14:05", ink: "warn" });
    const stale = three.map((f) => ({ ...f, st: 1 as const }));
    expect(footerView(payload(stale), false, "")).toMatchObject({ pips: 0, text: "NO FRESH DATA" });
    expect(footerView(payload(three.slice(0, 1)), false, "").pips).toBe(0);
    expect([footerLeft("server", true, true), footerLeft(null, true, true), footerLeft(null, false, true), footerLeft(null, false, false)]).toEqual(["NO SERVER >", "DEMO", "AUTO", ""]);
  });

  it("puts the tightest live window on the dial and the rest in rows", () => {
    const v = detailView(three[0], false);
    expect(v).toMatchObject({ dial: 1, word: "WEEK", status: "RESET 2D 18H", usedLimit: "" });
    expect(v.rows).toEqual([{ win: 0, code: "5H", value: "40%", right: "90M", idle: false }]);
    expect(detailView(feed("API", [win("M", 58, undefined, { u: 58, l: 100 })], { u: "usd", pd: "$58" }), false)).toMatchObject({ usedLimit: "$58 / $100", status: "$58 SPENT" });
    expect(detailView(feed("NEW", []), false)).toMatchObject({ dial: -1, word: "", status: "WAITING, see /config" });
    expect(stateHelp("STALE", "45M", 224)).toBe("STALE 45M, see /config");
    expect(tftWidth(stateHelp("STALE", "45M", 152), 2)).toBeLessThanOrEqual(152);
  });
});

describe("LcdScreen", () => {
  const draw = (p: DevicePayload | null, props: Partial<Parameters<typeof LcdScreen>[0]> = {}) => renderToStaticMarkup(createElement(LcdScreen, { payload: p, status: "live", ...props }));

  it("keeps the last numbers when the link is lost, says so, and explains on request", () => {
    const html = draw(payload(three), { status: "error" });
    expect(html).toContain(">CLAUDE<");
    expect(html).toContain("&gt;</text>");
    expect(html).toContain(">LINK LOST 14:05<");
    const help = draw(payload(three), { status: "error", explain: true });
    expect(help).not.toContain(">CLAUDE<");
    for (const s of ["LINK LOST", "NO SERVER", "Tap to try again now"]) expect(help).toContain(`>${s}<`);
    expect(draw(null, { status: "error" })).toContain(">NO SERVER<");
    expect(draw(null, { status: "loading" })).toContain(">STARTING<");
  });

  it("draws every face at both orientations, live and with the link lost", () => {
    for (const fc of [undefined, "signal-plan", "drawer-meters", "filament-bay", "flood"])
      for (const o of [0, 1] as const)
        for (const status of ["live", "error"] as const) expect(draw(payload(three, { fc, o }), { status })).toContain(fc === "flood" ? "Flood face, 3 plans" : ">CLAUDE<");
  });

  it("says how many plans only just last, after a lost link and the alerts", () => {
    const tight = three.map((f, i) => (i === 0 ? { ...f, lv: "ok" as const, ol: "warn" as const } : f));
    expect(footerView(payload(tight, { a: 0 }), false, "")).toMatchObject({ text: "1 TIGHT", ink: "warn" });
    expect(footerView(payload(tight, { a: 1 }), false, "")).toMatchObject({ text: "1 ALERT" });
    expect(footerView(payload(tight, { a: 0 }), true, "14:05")).toMatchObject({ text: "LINK LOST 14:05" });
  });

  it("goes dark in quiet hours until it is woken", () => {
    expect(draw(payload(three, { dim: 1 }))).toContain("dark for quiet hours");
    expect(draw(payload(three, { dim: 1 }), { awake: true })).not.toContain("dark for quiet hours");
  });
});

describe("DeviceBezel", () => {
  const draw = (props: Partial<Parameters<typeof DeviceBezel>[0]>) => renderToStaticMarkup(createElement(DeviceBezel, { payload: payload(three), status: "live", pollPulse: false, onBoot() {}, onBootLong() {}, ...props }));

  it("offers what a tap does as buttons", () => {
    expect(draw({})).toContain('aria-label="Next page"');
    expect(draw({ autoCycle: true })).toContain('aria-pressed="true"');
    expect(draw({ screenIndex: 2, onSelectScreen() {} })).toContain(">All feeds</button>");
    expect(draw({ status: "error" })).toContain(">What to do</button>");
    expect(draw({ status: "error", payload: null, onRetry() {} })).toContain(">Try again</button>");
    expect(draw({ payload: payload(three, { dim: 1 }) })).toContain(">Light it</button>");
    expect(draw({ controls: false })).not.toContain("Next page");
  });
});
