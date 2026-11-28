import type { MotionOptions } from "@/components/use-motion";
import type { Ambient } from "@/lib/phone-chrome";
import type { ThemeSpec } from "@/lib/theme";
import type { DeviceFeed } from "@/lib/types";

/**
 * What PhoneDisplay hands a face (src/lib/faces.ts). A face owns the content
 * box between the header and the footer: its multi-feed view, and a single-feed
 * view it opens itself when a feed is tapped.
 */
export type FaceProps = {
  /** The roster, at most 8 feeds, in server order. Each has 1-3 metered windows (DeviceWindow). */
  feeds: readonly DeviceFeed[];
  /** The palette for this face (the payload's `ph`, else `th`). Draw only with these nine roles. */
  spec: ThemeSpec;
  /** The content box, CSS px. Landscape when width > height. */
  width: number;
  height: number;
  /** The link is lost: draw the last readings dim, as a reading that is no longer live. */
  offline: boolean;
  /** Ambient light (crit glow, pulsing): runs ("live"), holds still ("static"), or is off. */
  ambient: Ambient;
  /** `snap` = no tweens (reduced motion, quiet hours, link lost); `startAt` = demo sync start, epoch ms. */
  motion: MotionOptions;
  /** Bumps when web fonts finish loading, for faces that measure text. */
  fontEpoch: number;
};
