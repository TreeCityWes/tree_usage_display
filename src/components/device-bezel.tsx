"use client";

import { useEffect, useRef, useState } from "react";
import { LcdScreen } from "@/components/lcd-screen";
import { bezel } from "@/lib/theme";
import { useDisplayPalette } from "@/components/display-theme";
import type { DevicePayload } from "@/lib/types";
import { cn } from "@/lib/utils";

/** Firmware LONG_PRESS_MS: holding BOOT this long toggles auto-rotate instead of advancing. */
const LONG_PRESS_MS = 900;

export function DeviceBezel({
  payload,
  status,
  sweepKey,
  pollPulse,
  screenIndex = 0,
  autoCycle = false,
  onBoot,
  onBootLong,
}: {
  payload: DevicePayload | null;
  status: "loading" | "live" | "error";
  sweepKey: number;
  pollPulse: boolean;
  screenIndex?: number;
  autoCycle?: boolean;
  /** Short BOOT press: next screen (client-side only, like the hardware button). */
  onBoot?: () => void;
  /** Long BOOT press (>= 900ms): toggle auto-rotate, mirroring the firmware. */
  onBootLong?: () => void;
}) {
  const phosphor = useDisplayPalette();
  const led =
    status === "live" ? phosphor.ok : status === "error" ? phosphor.crit : phosphor.warn;
  const liveGlow = status === "live" ? phosphor.glow : undefined;
  const landscape = payload?.o === 1;
  const pressAt = useRef<number | null>(null);
  const lcdHost = useRef<HTMLDivElement>(null);
  const [availableWidth, setAvailableWidth] = useState(0);
  const lcdWidth = landscape ? 320 : 240;
  const lcdHeight = landscape ? 240 : 320;
  const scale = availableWidth ? Math.min(1.25, availableWidth / lcdWidth) : 1;
  useEffect(() => {
    const host = lcdHost.current;
    if (!host) return;
    const observer = new ResizeObserver(([entry]) => setAvailableWidth(entry.contentRect.width));
    observer.observe(host);
    return () => observer.disconnect();
  }, []);

  const pressStart = () => {
    pressAt.current = Date.now();
  };
  const pressEnd = () => {
    if (pressAt.current === null) return;
    const held = Date.now() - pressAt.current;
    pressAt.current = null;
    if (held >= LONG_PRESS_MS) onBootLong?.();
    else onBoot?.();
  };

  return (
    <div className={cn("mx-auto min-w-0 w-full", landscape ? "max-w-[560px]" : "max-w-[440px]")}>
      <div
        className="relative rounded-[28px] p-4 shadow-[0_30px_80px_rgba(0,0,0,0.55),inset_0_1px_0_rgba(160,210,255,0.10)]"
        style={{ border: `1px solid ${bezel.border}`, background: bezel.shell }}
      >
        <div className="mb-3 flex items-center justify-between px-1">
          <div className="flex items-center gap-2">
            <span
              className={cn("size-2.5 rounded-full border border-black/40", pollPulse && status === "live" && "animate-pulse")}
              style={{ background: led, boxShadow: liveGlow ? `0 0 10px ${liveGlow}` : undefined }}
            />
            <span className="font-[family-name:var(--font-chakra)] text-[10px] tracking-[0.28em]" style={{ color: bezel.mute }}>
              PWR
            </span>
          </div>
          <div className="text-center">
            <div className="font-[family-name:var(--font-chakra)] text-[11px] tracking-[0.35em]" style={{ color: bezel.label }}>
              {payload?.hdr || "USAGE MONITOR"}
            </div>
            <div className="text-[9px] tracking-[0.22em]" style={{ color: bezel.mute }}>
              ESP32-2432S029 · 2.8&quot; TFT
            </div>
          </div>
          <div className="flex gap-1">
            {Array.from({ length: 6 }).map((_, i) => (
              <span key={i} className="h-3 w-[3px] rounded-full" style={{ background: bezel.grill }} />
            ))}
          </div>
        </div>

        <div className="rounded-[10px] p-2 shadow-[inset_0_0_0_1px_#111,inset_0_8px_18px_rgba(0,0,0,0.8)]" style={{ background: phosphor.well }}>
          <div ref={lcdHost} className="overflow-hidden rounded-[4px]" style={{ border: `1px solid ${phosphor.bg}` }}>
            <div
              className="mx-auto"
              style={{ width: lcdWidth * scale, height: lcdHeight * scale }}
            >
              <div className="origin-top-left" style={{ transform: `scale(${scale})` }}>
                <LcdScreen
                  payload={payload}
                  status={status}
                  sweepKey={sweepKey}
                  screenIndex={screenIndex}
                  autoCycle={autoCycle}
                />
              </div>
            </div>
          </div>
        </div>

        <div className="mt-4 flex items-center justify-between px-2">
          <button
            type="button"
            aria-label="BOOT button: press for the next screen, hold to toggle auto-rotate"
            onPointerDown={pressStart}
            onPointerUp={pressEnd}
            onPointerLeave={() => {
              pressAt.current = null;
            }}
            onKeyDown={(e) => {
              if ((e.key === "Enter" || e.key === " ") && pressAt.current === null) pressStart();
            }}
            onKeyUp={(e) => {
              if (e.key === "Enter" || e.key === " ") pressEnd();
            }}
            className="flex flex-col items-center gap-1 rounded-sm px-2 py-1 focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-none"
            style={
              {
                "--tw-ring-color": phosphor.glow,
                "--tw-ring-offset-color": bezel.shell,
              } as React.CSSProperties
            }
          >
            <span
              className="size-5 rounded-full border active:translate-y-px"
              style={{ background: bezel.shadow, borderColor: bezel.border }}
            />
            <span className="font-mono text-[10px] tracking-[0.18em]" style={{ color: bezel.mute }}>
              BOOT
            </span>
          </button>
          <div className="text-center">
            <div className="font-mono text-[10px] tracking-[0.18em]" style={{ color: bezel.mute }}>
              USB-C
            </div>
            <div className="mx-auto mt-1 h-1.5 w-10 rounded-full" style={{ background: bezel.shadow }} />
          </div>
          <div className="w-[52px]" aria-hidden="true" />
        </div>
      </div>
      <p className="mt-3 px-2 text-center text-xs text-muted-foreground">
        Live {landscape ? "320×240 landscape" : "240×320 portrait"} twin of the device. BOOT cycles{" "}
        pages and feeds (here and on hardware); hold it to toggle auto-rotate.
      </p>
    </div>
  );
}
