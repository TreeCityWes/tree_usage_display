"use client";

import { memo, startTransition, useEffect, useMemo, useState } from "react";
import { FACE_COMPONENTS } from "@/components/faces";
import { LcdScreen } from "@/components/lcd-screen";
import { Aura, PhoneFooter, PhoneHeader, useFontsLoaded } from "@/components/phone-chrome";
import { levelColor, PhoneTile } from "@/components/phone-tile";
import type { MotionOptions } from "@/components/use-motion";
import { cydFace } from "@/lib/faces";
import { chromeState, FOOTER_H, HEADER_H, type Ambient } from "@/lib/phone-chrome";
import { themeWireHex, type ThemeSpec } from "@/lib/theme";
import { tileLayout } from "@/lib/tile-layout";
import type { DeviceFeed, DevicePayload } from "@/lib/types";
import { takeTurn, useInView } from "./use-in-view";

const AT_REST: MotionOptions = { snap: true, selfTest: false, startAt: null };
const FRESH: MotionOptions = { snap: false, selfTest: true, startAt: null };

type CanvasProps = {
  face: string;
  feeds: readonly DeviceFeed[];
  spec: ThemeSpec;
  width: number;
  height: number;
  ambient: Ambient;
  motion: MotionOptions;
  fontEpoch: number;
};

/** What the phone draws between its header and footer, in true pixels. */
function FaceCanvas({ face, feeds, spec, width, height, ambient, motion, fontEpoch }: CanvasProps) {
  const Face = FACE_COMPONENTS[face];
  const tiles = useMemo(() => (Face ? [] : tileLayout(feeds.length, width, height, feeds)), [Face, feeds, width, height]);
  if (Face) return <Face {...{ feeds, spec, width, height, ambient, motion, fontEpoch }} offline={false} />;
  return tiles.map((geom) => (
    <PhoneTile key={feeds[geom.index].id} geom={geom} feed={feeds[geom.index]} spec={spec} ambient={ambient} motion={motion} fontEpoch={fontEpoch} />
  ));
}

const ground = (spec: ThemeSpec) => `radial-gradient(120% 90% at 50% 0%, ${spec.panel} 0%, ${spec.bg} 60%)`;

/** A miniature is drawn at this size and scaled down by the `--mini` property its gallery sets. */
export const MINI = { w: 576, h: 324, pad: 10 } as const;

/** One gallery picture: the real face, holding still, mounted only near the screen and in turn. */
export const FaceMini = memo(function FaceMini({ face, feeds, spec, fontEpoch }: Pick<CanvasProps, "face" | "feeds" | "spec" | "fontEpoch">) {
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  const near = useInView(el, "80px");
  // Further out than it mounts, so scrolling back a little finds it still there.
  const keep = useInView(el, "500px");
  const [drawn, setDrawn] = useState(false);
  const wanted = feeds.length > 0 && (near || (drawn && keep));

  useEffect(() => {
    if (!wanted) return;
    const leave = takeTurn(() => startTransition(() => setDrawn(true)));
    return () => {
      leave();
      setDrawn(false);
    };
  }, [wanted]);

  return (
    <div ref={setEl} inert aria-hidden="true" className="relative aspect-video w-full overflow-hidden [contain:strict]" style={{ background: ground(spec) }}>
      {wanted && drawn && (
        <div
          className="absolute top-0 left-0 origin-top-left"
          style={{ width: MINI.w, height: MINI.h, transform: "scale(var(--mini, 0))", fontFamily: "var(--font-lcd)", color: spec.text }}
        >
          <div className="absolute" style={{ inset: MINI.pad }}>
            <FaceCanvas {...{ face, feeds, spec, fontEpoch }} width={MINI.w - 2 * MINI.pad} height={MINI.h - 2 * MINI.pad} ambient="off" motion={AT_REST} />
          </div>
        </div>
      )}
    </div>
  );
});

const INSET = 12;
export const PHONE = { landscape: { w: 851, h: 393 }, portrait: { w: 393, h: 851 } } as const;

/** The whole phone screen, with its header and footer, at true size. */
export const PhoneScreen = memo(function PhoneScreen({
  face,
  feeds,
  spec,
  title,
  time,
  landscape,
  reduced,
}: {
  face: string;
  feeds: readonly DeviceFeed[];
  spec: ThemeSpec;
  title: string;
  time?: string;
  landscape: boolean;
  reduced: boolean;
}) {
  const fontEpoch = useFontsLoaded();
  const { w, h } = PHONE[landscape ? "landscape" : "portrait"];
  const roster = useMemo(() => feeds.slice(0, 8), [feeds]);
  const chrome = chromeState({ link: "live", hasPayload: true, feeds: roster, alerts: roster.filter((f) => f.lv !== "ok").length, quiet: false, demo: false, reduced, lostExpired: false });
  return (
    <div className="absolute inset-0 overflow-hidden" style={{ background: ground(spec), color: spec.text, fontFamily: "var(--font-lcd)" }}>
      <div className="absolute flex flex-col" style={{ inset: INSET }}>
        <PhoneHeader spec={spec} title={title} link={{ text: "LINK UP", tone: "dim" }} time={time} landscape={landscape} vw={w} hairline={{ kind: "full" }} initialWidth={w - 2 * INSET} />
        <div className="relative min-h-0 flex-1">
          <FaceCanvas
            // A new face starts from its lamp test, as it does on the phone.
            key={face}
            {...{ face, spec, fontEpoch }}
            feeds={roster}
            width={w - 2 * INSET}
            height={h - 2 * INSET - HEADER_H - FOOTER_H}
            ambient={chrome.ambient}
            motion={reduced ? AT_REST : FRESH}
          />
        </div>
        <PhoneFooter spec={spec} left={chrome.footerLeft} centre={null} right={chrome.footerRight} />
      </div>
      <Aura color={chrome.auraLevel ? levelColor(spec, chrome.auraLevel) : spec.glow} plan={chrome.aura} />
    </div>
  );
});

/** The small LCD: the face it can draw, in the palette it is sent. */
export const CydScreen = memo(function CydScreen({ face, feeds, spec, base }: { face: string; feeds: readonly DeviceFeed[]; spec: ThemeSpec; base: DevicePayload | null }) {
  const payload = useMemo<DevicePayload>(
    () => ({
      i: 8000,
      t: "12:00:00",
      hdr: "USAGE MONITOR",
      ...base,
      a: feeds.filter((f) => f.lv !== "ok").length,
      dim: 0,
      demo: 0,
      f: [...feeds],
      th: themeWireHex(spec),
      fc: cydFace(face),
    }),
    [base, face, feeds, spec],
  );
  return <LcdScreen payload={payload} status="live" sweepKey={0} />;
});
