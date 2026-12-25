import { rosterLayout } from "@/lib/roster-layout";
import type { DeviceFeed, DevicePayload } from "@/lib/types";
import type { ConfigFeed } from "../types";

type Previewed = Pick<ConfigFeed, "id" | "short" | "group" | "ghost" | "unit" | "warnAt" | "critAt">;

/**
 * The small display's list, with `name` typed into this feed's row. The room for a name depends on the other rows and on the status beside
 * it, so the real list is used. A feed that is not on the screens now is added.
 */
export function rowOnDevice(feed: Previewed, name: string, device: Pick<DevicePayload, "f" | "o" | "demo"> | null): {
  feeds: DeviceFeed[];
  /** As the display draws it. */
  drawn: string;
  /** As it was typed, in capitals. */
  wanted: string;
  /** It has characters the display's font lacks. */
  unprintable: boolean;
} {
  // A blank name keeps the old one, as the server does.
  const n = (name.trim() || feed.short).toUpperCase();
  // In demo mode the display shows made-up feeds, which say nothing about this one's neighbours.
  const now = device && !device.demo ? device.f : [];
  const own: DeviceFeed = now.find((f) => f.id === feed.id) ?? {
    id: feed.id,
    n,
    u: feed.unit,
    p: 42,
    lv: "ok",
    g: feed.ghost ? 1 : 0,
    pg: feed.group === "api" ? "A" : "S",
    w: [{ k: "W", u: 42, l: 100, p: 42, lv: "ok", r: 3 * 1440 + 600 }],
  };
  const mine = { ...own, n };
  const feeds = now.some((f) => f.id === feed.id) ? now.map((f) => (f.id === feed.id ? mine : f)) : [...now.slice(0, 7), mine];
  const drawn = rosterLayout(feeds, device?.o === 1).rows.find((row) => row.feed.id === feed.id)?.name ?? "";
  return { feeds, drawn, wanted: n, unprintable: /[^\x20-\x7e]/.test(n) };
}
