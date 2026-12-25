import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ArcadeFace, ArcadeSingleView } from "@/components/faces/arcade";
import type { FaceProps } from "@/components/faces/types";
import { arcadeBoard, arcadeCard, arcadeSingle, arcadeStatus, arcadeTime, barCells, energyLeft, hiScore, litCells, nextReset } from "@/lib/faces/arcade-layout";
import { arcadeText, fitLetters, hasLetter, letterPath, letterWidth, scorePath, SPRITE_H, SPRITE_KEYS, SPRITE_W, spriteFor, spriteRows } from "@/lib/faces/arcade-pixels";
import { createDefaultStore } from "@/lib/seed";
import { faceColorways } from "@/lib/theme";
import type { DeviceFeed } from "@/lib/types";
import { EVERY_STATE, expectApart, expectInside, expectReadable, faceProps, feed, idleWin, SIZES, win } from "./face-kit";

const paint = (partial: Partial<FaceProps> & { feeds: readonly DeviceFeed[] }) => renderToStaticMarkup(createElement(ArcadeFace, faceProps(partial)));

describe("arcade pixels", () => {
  it("draws every sprite on the full 16×14 grid with eyes", () => {
    for (const key of SPRITE_KEYS) {
      const rows = spriteRows(key);
      expect(rows, key).toHaveLength(SPRITE_H);
      for (const row of rows) expect(row, key).toMatch(new RegExp(`^[.#+o]{${SPRITE_W}}$`));
      expect(rows.join(""), key).toContain("o");
    }
  });

  it("gives every known provider a character of its own", () => {
    const ids = createDefaultStore(0).feeds.map((f) => f.id);
    expect(ids.length).toBeGreaterThan(10);
    expect(new Set(ids.map(spriteFor)).size).toBe(ids.length);
    expect(SPRITE_KEYS).toContain(spriteFor("manual-anything"));
    expect(spriteFor("manual-1")).toBe(spriteFor("manual-1"));
  });

  it("has a letter for everything the face says, and cuts what does not fit", () => {
    for (const ch of "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789%$!?.,:-+/'&()<>~#_…⧖ ") expect(hasLetter(ch), ch).toBe(true);
    expect(arcadeText("Café")).toBe("CAFE");
    expect(letterPath("日")).not.toBe("");
    expect(letterWidth("LEFT")).toBe(23);
    expect(fitLetters("SUPERGROK", 30)).toBe("SUPE…");
    expect(fitLetters("SUPERGROK", 60)).toBe("SUPERGROK");
    expect(letterWidth(fitLetters("NIGHTLY BUILD MINUTES", 50))).toBeLessThanOrEqual(50);
    // Whole pixels only: a path never holds a fraction.
    expect(`${letterPath("READY! 38%")}${scorePath("0123456789%-")}`).not.toContain(".");
  });
});

describe("arcade layout", () => {
  it("uses whole device pixels, and boards that hold every card", () => {
    for (const dpr of [1, 2, 2.625, 2.75, 3]) {
      for (const [w, h] of SIZES) {
        for (let n = 1; n <= 8; n += 1) {
          const b = arcadeBoard(n, w, h, dpr);
          expect(b.unit * dpr).toBeCloseTo(Math.round(b.unit * dpr), 6);
          expect(b.unit, `${w}x${h}@${dpr} n=${n}`).toBeGreaterThanOrEqual(1);
          expect(b.w * b.unit).toBeLessThanOrEqual(w + 0.01);
          expect(b.cards).toHaveLength(n);
          b.cards.forEach((c) => {
            expectInside({ x: 0, y: 0, w: b.w, h: b.h }, c);
            expect(Math.min(c.w, c.h) * b.unit).toBeGreaterThanOrEqual(44);
          });
          expectApart(b.cards);
        }
      }
    }
  });

  it("keeps a card's parts inside it and off each other", () => {
    for (const dpr of [1, 2.75]) {
      for (const [w, h] of SIZES) {
        for (let n = 1; n <= 8; n += 1) {
          for (const c of arcadeBoard(n, w, h, dpr).cards) {
            for (const extra of [0, 1, 2]) {
              const g = arcadeCard(c.w, c.h, extra);
              const parts = [g.name, g.score, g.status, g.bar, ...g.extras, ...(g.sprite ? [g.sprite] : []), { ...g.left, w: letterWidth("LEFT"), h: 7 }];
              parts.forEach((p) => {
                expectInside({ x: 0, y: 0, w: c.w, h: c.h }, p, `${w}x${h} n=${n} extra=${extra} card ${c.w}x${c.h}`);
                expect(Number.isInteger(p.x) && Number.isInteger(p.y)).toBe(true);
              });
              expectApart(parts);
            }
          }
        }
      }
    }
  });

  it("lays out the single view for one to three windows", () => {
    for (const dpr of [1, 2.75]) {
      for (const [w, h] of SIZES) {
        for (const n of [1, 2, 3]) {
          const g = arcadeSingle(n, w, h, dpr);
          expect(g.rows).toHaveLength(n);
          [g.player, ...g.rows].forEach((b) => expectInside({ x: 0, y: 0, w: g.w, h: g.h }, b, `${w}x${h}@${dpr} n=${n}`));
          expectApart([g.player, ...g.rows]);
        }
      }
    }
  });

  it("depletes: what is left, never empty while something is", () => {
    expect(energyLeft(win("W", 62))).toBe(38);
    expect(energyLeft(win("W", 0))).toBe(100);
    expect(energyLeft(win("W", 118))).toBe(0);
    expect(energyLeft(win("W", NaN))).toBe(100);
    expect(energyLeft(idleWin("5H"))).toBe(100);
    expect(litCells(0, 20)).toBe(0);
    expect(litCells(1, 20)).toBe(1);
    expect(litCells(99, 20)).toBe(19);
    expect(litCells(100, 20)).toBe(20);
    expect(barCells(3)).toBe(1);
  });

  it("shouts each state", () => {
    const shout = (f: DeviceFeed, offline = false) => arcadeStatus(f, f.w[0], offline).words[0];
    expect(shout(feed("a", [win("W", 10)]))).toBe("READY!");
    expect(shout(feed("a", [win("W", 75)]))).toBe("EASE UP");
    expect(shout(feed("a", [win("W", 95)]))).toBe("DANGER!");
    expect(shout(feed("a", [win("W", 100)]))).toBe("GAME OVER");
    expect(shout(feed("a", [win("W", 95)], { st: 1 }))).toBe("STALE");
    expect(shout(feed("a", [win("W", 95)], { g: 1 }))).toBe("TRACKED");
    expect(shout(feed("a", []))).toBe("WAITING");
    expect(shout(feed("a", [win("W", 95)]), true)).toBe("NO LINK");
    expect(arcadeTime(161)).toBe("3H");
    expect(arcadeTime(161, false)).toBe("2H 41M");
    expect(arcadeTime(0)).toBe("0M");
  });

  it("scores and times only live players", () => {
    expect(hiScore(EVERY_STATE, false)?.id).toBe("opencode");
    expect(hiScore(EVERY_STATE.slice(5), false)).toBeNull();
    expect(hiScore(EVERY_STATE, true)).toBeNull();
    expect(nextReset(EVERY_STATE, false)).toBe(41);
    expect(nextReset(EVERY_STATE.slice(5), false)).toBeNull();
  });
});

describe("arcade face", () => {
  it("renders every roster size in crisp pixels with spoken labels", () => {
    for (const [width, height] of SIZES) {
      for (const n of [1, 2, 3, 5, 8]) {
        const html = paint({ feeds: EVERY_STATE.slice(0, n), width, height });
        expect(html).not.toMatch(/NaN|undefined|Infinity/);
        expect(html.match(/<button/g) ?? []).toHaveLength(n === 1 ? 0 : n);
        expect(html.match(/<svg/g)).toHaveLength(html.match(/crispEdges/g)?.length ?? 0);
      }
    }
    const html = paint({ feeds: EVERY_STATE });
    expect(html).toContain("waiting for first reading");
    expect(html).toContain("BALANCE 41 percent");
  });

  it("empties the bar in steps, and holds still when values snap", () => {
    const feeds = [feed("a", [win("W", 95)]), feed("b", [win("W", 5)])];
    expect(paint({ feeds })).not.toMatch(/steps\(|arcade-hop\{/);
    const live = paint({ feeds, ambient: "live", motion: { snap: false, selfTest: false, startAt: null } });
    expect(live).toMatch(/clip-path 800ms steps\(\d+\)/);
    expect(live).toContain("arcade-hop{");
  });

  it("greys everything when the link is lost", () => {
    const spec = faceColorways("arcade")[0];
    const html = paint({ feeds: [feed("a", [win("W", 95)]), feed("b", [win("W", 75)])], spec, offline: true });
    expect(html).not.toContain(spec.crit);
    expect(html).not.toContain(spec.warn);
    expect(html).not.toContain(spec.glow);
  });

  it("shows a panel per window, and has readable inks", () => {
    const html = renderToStaticMarkup(
      createElement(ArcadeSingleView, { feed: EVERY_STATE[0], spec: faceColorways("arcade")[1], width: 820, height: 308, dpr: 1, offline: false, snap: true, back: true }),
    );
    for (const s of ["< ALL PLAYERS", "MONTH", "5 HOURS", "WEEK", "120% USED", "GAME OVER"]) expect(html).toContain(letterPath(s));
    expect(faceColorways("arcade")).toHaveLength(3);
    faceColorways("arcade").forEach(expectReadable);
  });
});
