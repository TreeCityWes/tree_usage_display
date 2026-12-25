/**
 * Roster layout A rules, readable one by one. The exact pixels and strings for
 * 2-8 feeds in both orientations are pinned by the golden table shared with
 * the firmware (tests/roster-golden.test.ts, firmware/tests/cyd_roster_test.cpp).
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { deviceScreenCount, LcdScreen, rosterPageCount } from "@/components/lcd-screen";
import {
  BAR_CELLS_MAX,
  BAR_MIN_W,
  CONTENT_TOP,
  CYD_EDGE,
  FONT_H,
  L_NAME_W,
  asciiFold,
  barCell,
  barCells,
  barTrim,
  dialWindow,
  durFull,
  durShort,
  fitTft,
  litCells,
  pctText,
  rosterFeedIn,
  rosterLayout,
  rosterPage,
  rosterRow,
  screenSize,
  soonestReset,
  tftWidth,
} from "@/lib/roster-layout";
import { themeFromWire } from "@/lib/theme";
import type { DeviceFeed, DevicePayload, DeviceWindow } from "@/lib/types";

const win = (k: string, p: number, r = 120, extra: Partial<DeviceWindow> = {}): DeviceWindow => ({
  k,
  u: p,
  l: 100,
  p,
  lv: p >= 90 ? "crit" : p >= 70 ? "warn" : "ok",
  r,
  ...extra,
});
/** An idle window exactly as the server sends it: no `r`. */
const idle5h: DeviceWindow = { k: "5H", u: 0, l: 100, p: 0, lv: "ok", i: 1 };

const feed = (n: string, w: DeviceWindow[], extra: Partial<DeviceFeed> = {}): DeviceFeed => ({
  id: n.toLowerCase().replace(/\s+/g, "-"),
  n,
  u: "%",
  p: Math.max(0, ...w.filter((x) => !x.i).map((x) => x.p)),
  lv: "ok",
  g: 0,
  w,
  ...extra,
});

const NAMES = ["CLAUDE", "CODEX", "OPENAI", "GROK", "KIMI", "Z.AI", "CURSOR", "FABLE"];
const roster = (n: number) => NAMES.slice(0, n).map((name, i) => feed(name, [win("5H", 10 + i * 9, 30 + i * 60), win("W", 40, 4000)]));
const ORIENTS = [false, true] as const;
const oname = (landscape: boolean) => (landscape ? "landscape" : "portrait");

describe("TFT text widths and cutting", () => {
  it("uses TFT_eSPI's FONT2 and FONT4 tables", () => {
    expect(tftWidth("00%", 2)).toBe(25);
    expect(tftWidth("idle", 2)).toBe(22);
    expect(tftWidth("5H", 2)).toBe(16);
    expect(tftWidth("CLAUDE", 4)).toBe(99);
    // Code points outside 32-127 count as a space.
    expect(tftWidth("é", 2)).toBe(tftWidth(" ", 2));
  });

  it("fitTft (cydFitText) keeps text that fits, else the longest prefix that fits with a trailing dot", () => {
    expect(fitTft("CLAUDE", 200, 2)).toBe("CLAUDE");
    const cut = fitTft("ANTIGRAVITY 3P", 50, 2);
    expect(cut.endsWith(".")).toBe(true);
    expect(tftWidth(cut, 2)).toBeLessThanOrEqual(50);
    // Trailing spaces are dropped before the dot.
    expect(fitTft("AB CDEFGHIJ", tftWidth("AB.", 2), 2)).toBe("AB.");
    expect(fitTft("ANTIGRAVITY", 2, 2)).toBe("");
  });
});

describe("the feed as main.cpp parses it", () => {
  it("folds non-ASCII to one `?` per code point and caps the name at 19 chars", () => {
    expect(asciiFold("Z.AI ✓", 20)).toBe("Z.AI ?");
    expect(rosterFeedIn(feed("OPENAI PLATFORM ORG BILLING", [win("M", 3)])).name).toBe("OPENAI PLATFORM ORG");
  });

  it("caps codes, dollar texts and windows like the payload buffers, and reads a missing reset as -1", () => {
    const f = rosterFeedIn(
      feed("X", [win("WEEK", 1.9, Number.NaN, { d: "$123456.78" }), win("W", 2), win("M", 3), win("D", 4)], { pd: "$1234567.89" }),
    );
    expect(f.w).toHaveLength(3);
    expect(f.w[0]).toMatchObject({ k: "WEE", pct: 1, resetMin: -1, disp: "$123456" });
    expect(f.pd).toBe("$1234567.");
  });
});

describe("rows fill the content area", () => {
  for (const landscape of ORIENTS) {
    for (let n = 2; n <= 8; n += 1) {
      it(`${oname(landscape)} with ${n} feeds: rows tile y 26 to H-26 by integer division`, () => {
        const { w, h } = screenSize(landscape);
        const geom = rosterLayout(roster(n), landscape);
        expect(geom.rows).toHaveLength(n);
        expect(geom.rows[0].row.y).toBe(CONTENT_TOP);
        const last = geom.rows[n - 1].row;
        expect(last.y + last.h).toBe(h - 26);
        geom.rows.forEach((r, i) => {
          expect(r.row).toEqual(rosterRow(w, h, n, i));
          expect(r.row.y).toBe(CONTENT_TOP + Math.floor((i * (h - 52)) / n));
          expect(r.sepY).toBe(i === 0 ? -1 : r.row.y);
        });
      });
    }
  }

  it("5 portrait rows are 53/54/53/54/54 (floor of i * 268 / 5)", () => {
    expect(rosterLayout(roster(5), false).rows.map((r) => r.row.h)).toEqual([53, 54, 53, 54, 54]);
  });

  it("lays out at most 8 feeds, and a lone feed still gets a half-height row", () => {
    expect(rosterLayout(roster(8).concat(roster(2)), false).rows).toHaveLength(8);
    expect(rosterLayout(roster(1), false).rows[0].row.h).toBe(134);
  });
});

describe("page template", () => {
  const modes: [boolean, number, string, 2 | 4][] = [
    [false, 2, "beside", 4],
    [false, 5, "beside", 4],
    [false, 6, "beside", 2],
    [false, 8, "beside", 2],
    [true, 2, "stack", 2],
    [true, 5, "stack", 2],
    [true, 6, "stack-tight", 2],
    [true, 7, "beside-col", 2],
    [true, 8, "beside-col", 2],
  ];
  for (const [landscape, n, mode, font] of modes) {
    it(`${oname(landscape)} ${n}: ${mode}, FONT${font} names`, () => {
      const p = rosterLayout(roster(n), landscape).page;
      expect(p.mode).toBe(mode);
      expect(p.font).toBe(font);
      expect(p.transparent).toBe(mode === "stack-tight");
    });
  }

  it("one name that misses FONT4 beside its status drops the whole page to FONT2", () => {
    const short = roster(3);
    expect(rosterLayout(short, false).page.font).toBe(4);
    const long = [...short.slice(0, 2), feed("ANTIGRAVITY 3P", [win("5H", 20, 299), win("W", 30, 5000)])];
    expect(rosterLayout(long, false).page.font).toBe(2);
  });

  it("never uses FONT4 below 48 px of row, and bars are 8/10/12 px by row height", () => {
    expect(rosterPage(240, 320, 6, 4).font).toBe(2);
    // Inner heights 133 (portrait 2), 43 (portrait 6) and 30 (landscape 6).
    expect([rosterPage(240, 320, 2, 2), rosterPage(240, 320, 6, 2), rosterPage(320, 240, 6, 2)].map((p) => [p.innerMin, p.barH])).toEqual([
      [133, 12],
      [43, 10],
      [30, 8],
    ]);
  });

  for (const landscape of ORIENTS) {
    it(`${oname(landscape)}: every name, status and window line stays inside its row and the text edges`, () => {
      const { w } = screenSize(landscape);
      for (let n = 2; n <= 8; n += 1) {
        const geom = rosterLayout(roster(n), landscape);
        const p = geom.page;
        for (const r of geom.rows) {
          const bottom = r.row.y + r.row.h;
          expect(r.nameY).toBeGreaterThanOrEqual(r.top);
          expect(r.nameY + FONT_H[p.font]).toBeLessThanOrEqual(bottom);
          expect(tftWidth(r.name, p.font)).toBeLessThanOrEqual(r.nameRoom);
          if (r.status) {
            expect(r.statusY + FONT_H[2]).toBeLessThanOrEqual(bottom);
            expect(r.statusX).toBeGreaterThanOrEqual(CYD_EDGE);
            expect(r.statusX + r.statusW).toBeLessThanOrEqual(w - CYD_EDGE);
          }
          for (const s of r.slots) {
            expect(r.top + s.textDy + FONT_H[2]).toBeLessThanOrEqual(bottom);
            expect(s.x0).toBeGreaterThanOrEqual(p.slotX0);
            expect(s.x1).toBeLessThanOrEqual(w - CYD_EDGE);
          }
          expect(r.slots[r.slots.length - 1].pctRight).toBe(w - CYD_EDGE);
        }
      }
    });
  }

  it("landscape puts the name column at x 8-92 and the window line from x 98", () => {
    for (let n = 2; n <= 8; n += 1) {
      const geom = rosterLayout(roster(n), true);
      expect(geom.page.nameX).toBe(CYD_EDGE);
      expect(geom.page.slotX0).toBe(CYD_EDGE + L_NAME_W + 6);
      for (const r of geom.rows) expect(r.nameRoom).toBeLessThanOrEqual(L_NAME_W);
    }
  });

  it("beside-col drops a status rather than cut the name", () => {
    const geom = rosterLayout([feed("ANTIGRAVITY 3P", [win("5H", 20, 299)]), ...roster(7)], true);
    expect(geom.page.mode).toBe("beside-col");
    const r = geom.rows[0];
    expect(r.status).toBe("");
    expect(r.statusKind).toBe("none");
  });
});

describe("slots and bars", () => {
  it("splits the window line evenly with 6 px gaps; the last slot ends on the right edge", () => {
    const geom = rosterLayout([feed("OPENCODE", [win("5H", 10), win("W", 50), win("M", 95)]), feed("CODEX", [win("W", 5)])], false);
    const [row0, row1] = geom.rows;
    expect(row0.slots.map((s) => [s.x0, s.x1])).toEqual([
      [8, 78],
      [84, 155],
      [161, 232],
    ]);
    expect(row0.slots.map((s) => s.code)).toEqual(["5H", "W", "M"]);
    expect(row0.slots.map((s) => s.pct)).toEqual(["10%", "50%", "95%"]);
    expect(row1.slots).toHaveLength(1);
    expect(row1.slots[0]).toMatchObject({ x0: 8, x1: 232 });
  });

  it("bar cells are 2 px or wider, at most 20, with 1 px gaps, and never overrun", () => {
    expect(barCells(59)).toBe(20);
    expect(barCells(58)).toBe(19);
    expect(barCells(1)).toBe(1);
    expect(barCell(59, 20)).toBe(2);
    for (let w = 1; w < 240; w += 1) {
      const c = barCells(w);
      expect(c).toBeLessThanOrEqual(BAR_CELLS_MAX);
      expect(barTrim(w, c)).toBeLessThanOrEqual(Math.max(w, 1));
      if (w >= BAR_MIN_W) expect(barCell(w, c)).toBeGreaterThanOrEqual(2);
    }
  });

  it("lights ceil(p * cells / 100) cells, none for idle or waiting", () => {
    expect([0, 1, 50, 99, 100, 250].map((p) => litCells(p, 20))).toEqual([0, 1, 10, 20, 20, 20]);
    const geom = rosterLayout([feed("CLAUDE", [idle5h, win("W", 47, 5100)]), feed("GROK", [])], false);
    expect(geom.rows[0].slots[0]).toMatchObject({ code: "5H", pct: "idle", lit: 0, idle: true });
    expect(geom.rows[0].slots[1].lit).toBe(litCells(47, geom.rows[0].slots[1].cells));
    expect(geom.rows[1].slots).toHaveLength(1);
    expect(geom.rows[1].slots[0]).toMatchObject({ win: null, code: "", pct: "--", lit: 0, waiting: true });
  });

  it("a slot keeps its bar width from 0% to 99%", () => {
    const [a, b] = rosterLayout([feed("CLAUDE", [win("5H", 0), win("W", 99)]), ...roster(1)], false).rows[0].slots;
    expect(a.barW).toBe(b.barW);
    expect(a.cells).toBe(b.cells);
  });

  it("pctText truncates, caps at 999+, and says idle or --", () => {
    expect(pctText(47, false, false)).toBe("47%");
    expect(pctText(1200, false, false)).toBe("999+");
    expect(pctText(5, true, false)).toBe("idle");
    expect(pctText(0, false, true)).toBe("--");
    expect(rosterFeedIn(feed("A", [win("W", 47.9)])).w[0].pct).toBe(47);
  });
});

describe("status text", () => {
  it("durFull is the phone's resetDuration; durShort is cydDurShort", () => {
    expect(durFull(32)).toBe("32M");
    expect(durFull(299)).toBe("4H 59M");
    expect(durFull(5100)).toBe("3D 13H");
    expect(durShort(32)).toBe("32M");
    expect(durShort(299)).toBe("4H");
    expect(durShort(6000)).toBe("4D");
  });

  it("the idle window is skipped for the dial and the soonest reset", () => {
    const w = rosterFeedIn(feed("A", [idle5h, win("W", 40, 4000)])).w;
    expect(dialWindow(w)).toBe(1);
    expect(soonestReset(w)).toBe(1);
    expect(soonestReset(rosterFeedIn(feed("A", [win("BAL", 20, 0), win("M", 5, 9000)])).w)).toBe(1);
    expect(soonestReset(rosterFeedIn(feed("A", [idle5h])).w)).toBe(-1);
  });

  it("orders the state word, balance, soonest reset, then spend", () => {
    const status = (f: DeviceFeed) => {
      const r = rosterLayout([f, ...roster(1)], false).rows[0];
      return [r.statusKind, r.status];
    };
    expect(status(feed("A", []))).toEqual(["state", "WAITING"]);
    expect(status(feed("A", [win("W", 5)], { st: 1 }))).toEqual(["state", "STALE"]);
    expect(status(feed("A", [win("W", 5)], { g: 1 }))).toEqual(["state", "TRACKED"]);
    expect(status(feed("GROK", [win("BAL", 40, Number.NaN, { d: "$8.85" })], { u: "usd", pd: "$8.85" }))).toEqual(["bal", "$8.85 LEFT"]);
    expect(status(feed("A", [win("5H", 10, 299), win("W", 40, 4000)]))).toEqual(["reset", "RESET 4H 59M"]);
    expect(status(feed("A", [idle5h, win("W", 47, 5100)]))).toEqual(["reset", "RESET 3D 13H"]);
    expect(status(feed("OPENAI", [win("M", 30, Number.NaN)], { u: "usd", pd: "$2.10" }))).toEqual(["spend", "$2.10 SPENT"]);
    expect(status(feed("A", [idle5h]))).toEqual(["none", ""]);
  });

  it("says RESET on every row or none: the word drops page-wide when one row misses it or it costs the big names", () => {
    const resets = (feeds: DeviceFeed[], landscape: boolean) =>
      rosterLayout(feeds, landscape).rows.filter((r) => r.statusKind === "reset").map((r) => r.status);
    const six = Array.from({ length: 6 }, (_, i) => feed(`F${i}`, [win("W", 10, i === 0 ? 32 : 5100)]));
    // Portrait has room for all six.
    expect(resets(six, false).every((s) => s.startsWith("RESET "))).toBe(true);
    // Landscape: `RESET 32M` would fit the 84 px column, `RESET 3D 13H` does not, so none say it.
    expect(resets(six, true)).toEqual(["32M", ...Array(5).fill("3D 13H")]);
    // Two portrait rows: the word alone would cost OPENCODE its FONT4 name.
    const two = [feed("OPENCODE", [win("5H", 10, 299)]), feed("CLAUDE", [win("W", 40, 5100)])];
    const g = rosterLayout(two, false);
    expect(g.page.font).toBe(4);
    expect(g.page.resetWord).toBe(false);
    expect(g.rows.map((r) => r.status)).toEqual(["4H 59M", "3D 13H"]);
    expect(rosterLayout(six, false).page.resetWord).toBe(true);
    // A name too wide for FONT4 either way: FONT2, and the word stays.
    const wide = rosterLayout([feed("ANTIGRAVITY 3P", [win("W", 40, 5100)]), feed("CLAUDE", [win("W", 40, 5100)])], false);
    expect(wide.page.font).toBe(2);
    expect(wide.rows.map((r) => [r.name, r.status])).toEqual([
      ["ANTIGRAVITY 3P", "RESET 3D 13H"],
      ["CLAUDE", "RESET 3D 13H"],
    ]);
  });

  it("drops the RESET word when it would cut a name the plain countdown leaves whole", () => {
    const six = [feed("OPENAI PLATFORM ORG", [win("W", 10, 5100)]), ...Array.from({ length: 5 }, (_, i) => feed(`F${i}`, [win("W", 10, 5100)]))];
    const g = rosterLayout(six, false);
    expect(g.page.resetWord).toBe(false);
    expect(g.rows[0].name).toBe("OPENAI PLATFORM ORG");
    expect(g.rows.map((r) => r.status)).toEqual(Array(6).fill("3D 13H"));
  });

  it("the stale name carries no `!`: the STALE word says it", () => {
    expect(rosterLayout([feed("KIMI", [win("W", 5)], { st: 1 }), ...roster(1)], false).rows[0].name).toBe("KIMI");
  });
});

describe("LCD preview roster", () => {
  const payload = (f: DeviceFeed[], o: 0 | 1 = 0): DevicePayload => ({ i: 8000, t: "14:00", hdr: "USAGE", a: 0, f, o, dim: 0, demo: 0 });

  it("cycles one roster page then a detail per feed; a lone feed pins its detail", () => {
    expect(deviceScreenCount(null)).toBe(1);
    expect(deviceScreenCount(payload([]))).toBe(1);
    expect(deviceScreenCount(payload(roster(1)))).toBe(1);
    expect(rosterPageCount(payload(roster(1)))).toBe(0);
    expect(deviceScreenCount(payload(roster(5)))).toBe(6);
    expect(rosterPageCount(payload(roster(5)))).toBe(1);
  });

  it("renders the laid-out names and windows, an idle window as `idle`, and no page title or +N MORE", () => {
    const feeds = [feed("CLAUDE", [idle5h, win("W", 93, 4000)]), ...roster(7).slice(1)];
    for (const o of [0, 1] as const) {
      const html = renderToStaticMarkup(createElement(LcdScreen, { payload: payload(feeds, o), status: "live", sweepKey: 0 }));
      for (const r of rosterLayout(feeds, o === 1).rows) expect(html).toContain(`>${r.name}<`);
      for (const f of feeds) expect(html).toContain(`>${f.n}<`);
      expect(html).toContain(">idle<");
      expect(html).not.toContain("MORE");
      expect(html).not.toContain("SUBSCRIPTION");
    }
  });
});

describe("LCD preview stale and tracked cues", () => {
  const spec = themeFromWire(undefined);
  const payload = (f: DeviceFeed[], o: 0 | 1 = 0): DevicePayload => ({ i: 8000, t: "14:00", hdr: "USAGE", a: 0, f, o, dim: 0, demo: 0 });
  const render = (f: DeviceFeed[], o: 0 | 1, screenIndex = 0) =>
    renderToStaticMarkup(createElement(LcdScreen, { payload: payload(f, o), status: "live", sweepKey: 0, screenIndex }));
  /** The fill of the text that prints exactly `text`. */
  const inkOf = (html: string, text: string) => new RegExp(`fill="(#[0-9a-f]{6})"[^>]*>${text.replace(/[.$%]/g, "\\$&")}</text>`).exec(html)?.[1];

  const stale = feed("KIMI", [win("5H", 80, 50), win("W", 5, 4000)], { st: 1, eta: "FULL ~3:40PM" });
  const tracked = feed("GROK", [win("W", 41, 4000)], { g: 1 });
  const fresh = feed("CLAUDE", [win("5H", 10, 50), win("W", 40, 4000)], { eta: "FULL ~9:15PM" });
  const feeds = [stale, tracked, fresh];

  it.each([0, 1] as const)("roster (o=%i): stale and tracked names stay in `text`; the status word and dim numbers carry the cue", (o) => {
    const html = render(feeds, o);
    // The CYD prints every roster name in textInk(), which is `text` while the link is up.
    for (const name of ["KIMI", "GROK", "CLAUDE"]) expect(inkOf(html, name)).toBe(spec.text);
    expect(inkOf(html, "STALE")).toBe(spec.dim);
    expect(inkOf(html, "TRACKED")).toBe(spec.dim);
    // Last-known numbers are dimmed; a fresh feed's keep their level colour.
    expect(inkOf(html, "80%")).toBe(spec.dim);
    expect(inkOf(html, "41%")).toBe(spec.dim);
    expect(inkOf(html, "10%")).toBe(spec.glow);
    expect(html).not.toContain("!");
  });

  it.each([0, 1] as const)("detail (o=%i): the state word outranks the ETA and every reset", (o) => {
    // Screen 0 is the roster; feed i's detail is screen 1 + i.
    const staleHtml = render(feeds, o, 1);
    expect(staleHtml).toContain(">KIMI<");
    expect(staleHtml).not.toContain("KIMI!");
    // In the ETA's place with where to look, and on the other window's row, as the CYD's status slot and rows print it.
    expect(staleHtml).toContain(">STALE, see /config<");
    expect(staleHtml.split(">STALE<")).toHaveLength(1 + 1);
    expect(staleHtml).not.toContain("FULL ~3:40PM");
    expect(staleHtml).not.toContain("RESET");

    const trackedHtml = render(feeds, o, 2);
    expect(trackedHtml).toContain(">GROK<");
    expect(trackedHtml.split(">TRACKED<")).toHaveLength(1 + 1);
    expect(trackedHtml).not.toContain("RESET");

    // A fresh feed still shows its ETA and resets.
    const freshHtml = render(feeds, o, 3);
    expect(freshHtml).toContain("FULL ~9:15PM");
    expect(freshHtml).toContain(">50M<");
    expect(freshHtml).not.toContain(">STALE<");
    expect(freshHtml).not.toContain(">TRACKED<");
  });

  it("detail: an idle window draws an empty bar and no reset, with or without a stray reading", () => {
    /** Bar cells and dial segments drawn as the needle: one per live reading. */
    const needles = (html: string) => html.split(`fill="${spec.text}"></rect>`).length + html.split(`fill="${spec.text}"></path>`).length - 2;
    for (const five of [idle5h, { ...idle5h, p: 35, r: 300 }]) {
      const html = render([feed("CLAUDE", [five, win("W", 93, 4000)]), fresh], 0, 1);
      expect(html).toContain(">idle<");
      expect(html).not.toContain(">35%<");
      expect(html).not.toContain(">5H 0M<");
      expect(html.split("RESET ")).toHaveLength(2); // the week's only, under the dial
      expect(needles(html)).toBe(1 + 1); // the dial's, and the footer's page pip
    }
    // A lone idle window: `idle` beside its word, an unlit dial and no reset.
    const lone = render([feed("CLAUDE", [idle5h])], 0, 0);
    expect(lone).toContain(">idle<");
    expect(needles(lone)).toBe(0);
    expect(lone).not.toContain("RESET");
  });
});