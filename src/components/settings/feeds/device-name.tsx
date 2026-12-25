"use client";

import { useMemo } from "react";
import { RosterRow } from "@/components/lcd-screen";
import { Input } from "@/components/ui";
import { SHORT_MAX } from "@/lib/backup";
import { rosterLayout, screenSize } from "@/lib/roster-layout";
import { themeFromWire } from "@/lib/theme";
import type { DeviceFeed, DevicePayload } from "@/lib/types";
import { rowOnDevice } from "./preview";
import type { ConfigFeed } from "../types";

const SCALE = 1.25;

/** The feed's own row, drawn as the small display draws it, among the feeds it shares the page with. */
function DeviceRow({ feeds, id, device }: { feeds: DeviceFeed[]; id: string; device: DevicePayload | null }) {
  const landscape = device?.o === 1;
  const spec = useMemo(() => themeFromWire(device?.th), [device?.th]);
  const { page, rows } = rosterLayout(feeds, landscape);
  const geom = rows.find((row) => row.feed.id === id);
  if (!geom) return null;
  const { w } = screenSize(landscape);
  return (
    <div aria-hidden="true" className="max-w-full overflow-hidden rounded-sm border border-edge" style={{ width: w * SCALE + 2, height: geom.row.h * SCALE + 2, background: spec.bg }}>
      <div className="relative origin-top-left" style={{ width: w, height: geom.row.h, transform: `scale(${SCALE})` }}>
        <div className="absolute inset-x-0" style={{ top: -geom.row.y }}>
          <RosterRow geom={{ ...geom, sepY: -1 }} page={page} spec={spec} scrW={w} />
        </div>
      </div>
    </div>
  );
}

/** The short name, with the row it makes on the small display and a sentence when it does not fit. */
export function DeviceName({ feed, value, onValueChange, onBlur, device }: {
  feed: ConfigFeed;
  value: string;
  onValueChange: (value: string) => void;
  onBlur: () => void;
  device: DevicePayload | null;
}) {
  const { feeds, drawn, wanted, unprintable } = rowOnDevice(feed, value, device);
  const problem = unprintable
    ? "The small display has only plain letters, digits and signs. Others show as a question mark."
    : drawn !== wanted
      ? `Too long for its row. The small display shows “${drawn}”.`
      : null;
  return (
    <div className="flex min-w-0 flex-col gap-2.5">
      <Input
        label="Name on the small display"
        info="The $10 screen has little room, so it has a name of its own, always in capitals."
        value={value}
        onValueChange={onValueChange}
        onBlur={onBlur}
        maxLength={SHORT_MAX}
        autoComplete="off"
        spellCheck={false}
        className="uppercase"
      />
      <DeviceRow feeds={feeds} id={feed.id} device={device} />
      <p role="status" className="text-[0.8125rem] text-dim">
        {problem ?? "Fits its row."}
      </p>
    </div>
  );
}
