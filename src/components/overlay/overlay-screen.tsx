"use client";

import { Overlay } from "./overlay";
import type { OverlayOptions } from "./options";
import { useOverlayFeed } from "./use-overlay-feed";

/** The page OBS loads: the overlay on nothing. `data-state` is for whoever debugs it from OBS's Interact window. */
export function OverlayScreen({ options }: { options: OverlayOptions }) {
  const { payload, live, locked } = useOverlayFeed();
  return (
    <main className="fixed inset-0 overflow-hidden" aria-label="AI plan usage" data-state={locked ? "locked" : !live ? "offline" : payload ? "live" : "starting"}>
      <Overlay payload={payload} live={live} options={options} />
    </main>
  );
}
