"use client";

import { useMemo, useState, type CSSProperties } from "react";
import { FaceMini, MINI } from "@/components/appearance/face-canvas";
import { useInView } from "@/components/appearance/use-in-view";
import { useReadings } from "@/components/appearance/use-readings";
import { useFontsLoaded } from "@/components/phone-chrome";
import { screenTheme } from "@/lib/theme";
import type { Look } from "@/lib/types";
import { useConfig } from "./use-config";

const WIDTH = 144;

/** Looks as a phone draws them, small and still, with the user's own readings while they are in view. */
export function useLiveLooks() {
  const { config, customBg, customGlow } = useConfig();
  const [root, setRoot] = useState<HTMLElement | null>(null);
  const { feeds } = useReadings(useInView(root), false);
  const fontEpoch = useFontsLoaded();
  const saved = config?.savedThemes;
  return { setRoot, feeds, fontEpoch, settings: useMemo(() => ({ customBg, customGlow, savedThemes: saved }), [customBg, customGlow, saved]) };
}

export function LookLive({ look, live }: { look: Look; live: Omit<ReturnType<typeof useLiveLooks>, "setRoot"> }) {
  const { face, theme } = look;
  const { settings } = live;
  const spec = useMemo(() => screenTheme({ ...settings, theme }, face), [settings, theme, face]);
  return (
    <div className="shrink-0 overflow-hidden rounded-sm border border-edge" style={{ width: WIDTH, "--mini": (WIDTH - 2) / MINI.w } as CSSProperties}>
      <FaceMini face={face} feeds={live.feeds} spec={spec} fontEpoch={live.fontEpoch} />
    </div>
  );
}
