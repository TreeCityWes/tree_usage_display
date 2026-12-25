import { describe, expect, it } from "vitest";
import { newAlerts } from "@/components/alerts/browser-alerts";
import { chimeFor, chimeLevels } from "@/components/alerts/use-alert-chime";
import type { AlertLogEntry } from "@/lib/alert-message";
import type { AlertLevel, DeviceFeed } from "@/lib/types";

const entry = (id: string, over: Partial<AlertLogEntry> = {}): AlertLogEntry => ({
  id, at: 1, kind: "alert", level: "crit", title: id, items: [], status: "sent", results: [], ...over,
});
const feed = (id: string, lv: AlertLevel, over: Partial<DeviceFeed> = {}): DeviceFeed => ({
  id, n: id, u: "%", p: 1, lv, g: 0, w: [{ k: "W", u: 1, l: 100, p: 1, lv }], ...over,
});

describe("browser notifications", () => {
  it("announce new alerts once, oldest first, and leave out tests and held ones", () => {
    const log = [
      entry("e", { kind: "test" }),
      entry("d", { status: "held" }),
      entry("c", { status: "none" }),
      entry("b", { status: "failed" }),
      entry("a"),
    ];
    expect(newAlerts(log, new Set(["a"])).map((e) => e.id)).toEqual(["b", "c"]);
    expect(newAlerts(log, new Set(log.map((e) => e.id)))).toEqual([]);
  });
});

describe("alert chime", () => {
  const rise = (before: DeviceFeed[], after: DeviceFeed[]) => chimeFor(chimeLevels(before), chimeLevels(after));

  it("sounds when a feed rises, with critical first", () => {
    expect(rise([feed("a", "ok")], [feed("a", "warn")])).toBe("warn");
    expect(rise([feed("a", "warn")], [feed("a", "crit")])).toBe("crit");
    expect(rise([feed("a", "ok"), feed("b", "ok")], [feed("a", "warn"), feed("b", "crit")])).toBe("crit");
  });

  it("stays silent when nothing rose", () => {
    expect(rise([feed("a", "crit")], [feed("a", "crit")])).toBeNull();
    expect(rise([feed("a", "crit")], [feed("a", "warn")])).toBeNull();
    // First seen, stale, ghosted or without a reading: no news.
    expect(rise([], [feed("a", "crit")])).toBeNull();
    expect(rise([feed("a", "ok")], [feed("a", "crit", { st: 1 })])).toBeNull();
    expect(rise([feed("a", "ok", { g: 1 })], [feed("a", "crit", { g: 1 })])).toBeNull();
    expect(rise([feed("a", "ok", { w: [] })], [feed("a", "crit")])).toBeNull();
  });
});
