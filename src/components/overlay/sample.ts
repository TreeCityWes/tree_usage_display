/** Invented readings for the studio: a stand-in roster, and one feed pushed over a line to try a callout. */

import type { DeviceFeed, DevicePayload, DeviceWindow } from "@/lib/types";
import { alertLevel } from "@/lib/quotas";
import type { Callout } from "./reading";

function feed(id: string, n: string, windows: [k: string, p: number, r: number][]): DeviceFeed {
  const w = windows.map(([k, p, r]): DeviceWindow => ({ k, u: p, l: 100, p, r, lv: alertLevel(p) }));
  const p = Math.max(...w.map((x) => x.p));
  return { id, n, u: "%", p, lv: alertLevel(p), g: 0, pg: "S", wa: 70, ca: 90, w };
}

export const SAMPLE_FEEDS: DeviceFeed[] = [
  feed("codex", "CODEX", [["5H", 18, 220], ["W", 94, 2860]]),
  feed("claude", "CLAUDE", [["5H", 62, 160], ["W", 48, 5860]]),
  feed("claude-fable", "FABLE", [["W", 83, 5860]]),
  feed("opencode", "OPENCODE", [["5H", 7, 95], ["W", 31, 4100], ["M", 44, 19200]]),
  feed("grok-sub", "SUPERGROK", [["W", 21, 8260]]),
];

export function samplePayload(base: DevicePayload | null): DevicePayload {
  const rest = base ?? { i: 8000, t: "12:00:00", hdr: "", a: 0, dim: 0 as const, demo: 0 as const };
  return { ...rest, demo: 0, f: SAMPLE_FEEDS };
}

/**
 * The payload with one feed's fullest window just before or just after a
 * crossing or a reset, so the real detection raises the real callout.
 */
export function trial(payload: DevicePayload, feedId: string, kind: Callout["kind"], after: boolean): DevicePayload {
  const f = payload.f.map((item) => {
    if (item.id !== feedId || item.w.length === 0) return item;
    const wa = item.wa ?? 70;
    const ca = item.ca ?? 90;
    const [from, to] = kind === "reset" ? [ca - 4, 0] : kind === "crit" ? [ca - 6, ca + 1] : [wa - 8, wa + 2];
    const p = after ? to : from;
    const main = item.w.reduce((best, w, i) => (w.p > item.w[best].p ? i : best), 0);
    const w = item.w.map((x, i): DeviceWindow => {
      if (i !== main) return x.p >= p ? { ...x, p: Math.max(0, p - 1), lv: "ok" } : x;
      const running = { ...x };
      delete running.i;
      return { ...running, p, lv: alertLevel(p, wa, ca), r: kind === "reset" && after ? 10_000 : 30 };
    });
    const fresh: DeviceFeed = { ...item, p, lv: alertLevel(p, wa, ca), w };
    delete fresh.st;
    delete fresh.eta;
    return fresh;
  });
  return { ...payload, f };
}
