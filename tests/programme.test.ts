import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { activeLook, dropMissingThemes, parseProgramme } from "@/lib/programme";
import { toDevicePayload } from "@/lib/quotas";
import { createDefaultStore } from "@/lib/seed";
import type { Programme, Store } from "@/lib/types";

const originalTz = process.env.TZ;
beforeAll(() => {
  process.env.TZ = "America/New_York";
});
afterAll(() => {
  if (originalTz === undefined) delete process.env.TZ;
  else process.env.TZ = originalTz;
});

const at = (iso: string) => new Date(iso).getTime();
const store = (programme: Programme, extra: Partial<Store> = {}): Store => ({
  ...createDefaultStore(0), face: "halo", theme: "amber", programme, ...extra,
});
const schedule = (...slots: [string, string][]): Programme => ({
  mode: "schedule",
  slots: slots.map(([start, face]) => ({ start, face, theme: "phosphor" })),
});
const face = (programme: Programme, now: number) => activeLook(store(programme), now).face;

describe("activeLook", () => {
  it("is the stored look when off, unset, or in demo mode", () => {
    const day = schedule(["08:00", "flood"]);
    expect(activeLook(store({ mode: "off" }), 0)).toEqual({ face: "halo", theme: "amber" });
    expect(activeLook(createDefaultStore(0), 0)).toEqual({ face: "classic", theme: "phosphor" });
    expect(activeLook(store(day, { demo: true }), 0)).toEqual({ face: "halo", theme: "amber" });
    expect(activeLook(store(day), 0)).toEqual({ face: "flood", theme: "phosphor" });
  });

  it("schedule: a slot holds from its start to the next, wrapping midnight", () => {
    const p = schedule(["22:00", "flood"], ["07:30", "meridian"]);
    expect(face(p, at("2026-06-10T07:29:59-04:00"))).toBe("flood");
    expect(face(p, at("2026-06-10T07:30:00-04:00"))).toBe("meridian");
    expect(face(p, at("2026-06-10T21:59:59-04:00"))).toBe("meridian");
    expect(face(p, at("2026-06-10T22:00:00-04:00"))).toBe("flood");
    expect(face(p, at("2026-06-11T00:00:00-04:00"))).toBe("flood");
  });

  it("schedule: a slot in the hour skipped in spring starts when the clock jumps past it", () => {
    const p = schedule(["01:00", "flood"], ["02:30", "meridian"], ["03:30", "tessera"]);
    const jump = at("2026-03-08T03:00:00-04:00");
    expect(face(p, jump - 1)).toBe("flood");
    expect(face(p, jump)).toBe("meridian");
    expect(face(p, jump + 30 * 60_000)).toBe("tessera");
  });

  it("schedule: a slot in the hour repeated in autumn starts once and stays", () => {
    const p = schedule(["00:00", "flood"], ["01:30", "meridian"], ["02:00", "tessera"]);
    const start = at("2026-11-01T01:30:00-04:00");
    const end = at("2026-11-01T02:00:00-05:00");
    expect(face(p, start - 1)).toBe("flood");
    for (let t = start; t < end; t += 60_000) expect(face(p, t), new Date(t).toISOString()).toBe("meridian");
    expect(face(p, end)).toBe("tessera");
  });

  it("rotate: takes turns by the clock alone, so a restart changes nothing", () => {
    const p: Programme = {
      mode: "rotate", everyMin: 15, items: [{ face: "halo", theme: "amber" }, { face: "flood", theme: "matrix" }],
    };
    const t = at("2026-06-10T12:00:00-04:00");
    const seen = [0, 14, 15, 29, 30].map((min) => face(p, t + min * 60_000));
    expect(seen[0]).toBe(seen[1]);
    expect(seen[2]).not.toBe(seen[1]);
    expect(seen[3]).toBe(seen[2]);
    expect(seen[4]).toBe(seen[0]);
  });

  it("rotate: a daily rotation turns over at local midnight, across a clock change too", () => {
    const p: Programme = {
      mode: "rotate", everyMin: 1440, items: [{ face: "halo", theme: "amber" }, { face: "flood", theme: "matrix" }],
    };
    for (const midnight of ["2026-06-10T00:00:00-04:00", "2026-03-09T00:00:00-04:00", "2026-11-02T00:00:00-05:00"]) {
      expect(face(p, at(midnight) - 1)).not.toBe(face(p, at(midnight)));
      expect(face(p, at(midnight))).toBe(face(p, at(midnight) + 23 * 3600_000));
    }
  });

  it("drives the device payload's face and palettes", () => {
    const payload = toDevicePayload(store(schedule(["00:00", "flood"])), 0);
    expect(payload.fc).toBe("flood");
    expect(payload.th?.startsWith("040A12")).toBe(true);
    expect(toDevicePayload(store(schedule(["00:00", "classic"])), 0).fc).toBeUndefined();
  });
});

describe("parseProgramme", () => {
  const look = { face: "halo", theme: "amber" };

  it("accepts each mode and sorts slots by start", () => {
    expect(parseProgramme({ mode: "off" }, [])).toEqual({ mode: "off" });
    expect(parseProgramme({ mode: "schedule", slots: [{ start: "22:00", ...look }, { start: "07:30", ...look }] }, []))
      .toMatchObject({ slots: [{ start: "07:30" }, { start: "22:00" }] });
    const rotate = { mode: "rotate", everyMin: 1440, items: [look] };
    expect(parseProgramme(rotate, [])).toEqual(rotate);
  });

  it("rejects everything else with a message that names the problem", () => {
    const bad: [unknown, RegExp][] = [
      [null, /mode must be/],
      [{ mode: "shuffle" }, /mode must be/],
      [{ mode: "off", slots: [] }, /unknown field "slots"/],
      [{ mode: "schedule", slots: [] }, /1 to 8/],
      [{ mode: "schedule", slots: Array(9).fill({ start: "01:00", ...look }) }, /1 to 8/],
      [{ mode: "schedule", slots: [{ start: "24:00", ...look }] }, /slots\[0\]: start/],
      [{ mode: "schedule", slots: [{ start: "7:30", ...look }] }, /slots\[0\]: start/],
      [{ mode: "schedule", slots: [{ start: "07:30", ...look }, { start: "07:30", ...look }] }, /same time/],
      [{ mode: "schedule", slots: [{ start: "07:30", face: "nope", theme: "amber" }] }, /face must be/],
      [{ mode: "schedule", slots: [{ start: "07:30", face: "halo", theme: "saved:nope" }] }, /theme must be/],
      [{ mode: "rotate", everyMin: 0, items: [look] }, /everyMin/],
      [{ mode: "rotate", everyMin: 1441, items: [look] }, /everyMin/],
      [{ mode: "rotate", everyMin: 1.5, items: [look] }, /everyMin/],
      [{ mode: "rotate", everyMin: 5, items: [] }, /1 to 8/],
      [{ mode: "rotate", everyMin: 5, items: ["halo"] }, /items\[0\] must be an object/],
    ];
    for (const [value, message] of bad) expect(() => parseProgramme(value, []), JSON.stringify(value)).toThrow(message);
  });
});

describe("dropMissingThemes", () => {
  it("points deleted saved themes at the default, in the theme and the programme", () => {
    const items = [{ face: "halo", theme: "saved:gone" }, { face: "flood", theme: "amber" }];
    const s = dropMissingThemes(store({ mode: "rotate", everyMin: 5, items }, { theme: "saved:gone" }));
    expect(s.theme).toBe("phosphor");
    expect(s.programme).toEqual({ mode: "rotate", everyMin: 5, items: [{ face: "halo", theme: "phosphor" }, items[1]] });
    expect(dropMissingThemes(s)).toBe(s);
  });
});
