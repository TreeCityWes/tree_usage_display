"use client";

import { LcdScreen } from "@/components/lcd-screen";
import { bezel, phosphor } from "@/lib/theme";
import type { DevicePayload } from "@/lib/types";
import { cn } from "@/lib/utils";

export function DeviceBezel({
  payload,
  status,
  sweepKey,
  pollPulse,
  onSelect,
  onAuto,
}: {
  payload: DevicePayload | null;
  status: "loading" | "live" | "error";
  sweepKey: number;
  pollPulse: boolean;
  onSelect: () => void;
  onAuto: () => void;
}) {
  const led =
    status === "live" ? phosphor.ok : status === "error" ? phosphor.crit : phosphor.warn;

  return (
    <div className="mx-auto w-full max-w-[440px]">
      <div
        className="relative rounded-[28px] p-4 shadow-[0_30px_80px_rgba(0,0,0,0.55),inset_0_1px_0_rgba(255,210,160,0.12)]"
        style={{ border: `1px solid ${bezel.border}`, background: bezel.shell }}
      >
        <div className="mb-3 flex items-center justify-between px-1">
          <div className="flex items-center gap-2">
            <span
              className={cn("size-2.5 rounded-full border border-black/40", pollPulse && status === "live" && "animate-pulse")}
              style={{ background: led, boxShadow: status === "live" ? `0 0 10px ${phosphor.glow}` : undefined }}
            />
            <span className="font-[family-name:var(--font-chakra)] text-[10px] tracking-[0.28em]" style={{ color: bezel.mute }}>
              PWR
            </span>
          </div>
          <div className="text-center">
            <div className="font-[family-name:var(--font-chakra)] text-[11px] tracking-[0.35em]" style={{ color: bezel.label }}>
              LIMITRIG
            </div>
            <div className="text-[9px] tracking-[0.22em]" style={{ color: bezel.mute }}>
              ESP32-2432S028 · P3 AMBER
            </div>
          </div>
          <div className="flex gap-1">
            {Array.from({ length: 6 }).map((_, i) => (
              <span key={i} className="h-3 w-[3px] rounded-full" style={{ background: bezel.grill }} />
            ))}
          </div>
        </div>

        <div className="rounded-[10px] p-2 shadow-[inset_0_0_0_1px_#111,inset_0_8px_18px_rgba(0,0,0,0.8)]" style={{ background: phosphor.well }}>
          <div className="overflow-hidden rounded-[4px]" style={{ border: `1px solid ${phosphor.bg}` }}>
            <div className="h-[240px] w-[320px] origin-top-left max-[360px]:scale-[0.92] sm:h-[300px] sm:w-[400px]">
              <div className="origin-top-left sm:scale-[1.25]">
                <LcdScreen payload={payload} status={status} sweepKey={sweepKey} />
              </div>
            </div>
          </div>
        </div>

        <div className="mt-4 flex items-center justify-between px-2">
          <button
            type="button"
            aria-label="Cycle focused feed"
            onClick={onSelect}
            className="group flex flex-col items-center gap-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ffc857] focus-visible:ring-offset-0"
          >
            <span
              className="size-9 rounded-full shadow-[0_4px_0_#0c0a08] active:translate-y-0.5 active:shadow-none"
              style={{
                border: `1px solid ${bezel.buttonRim}`,
                background: `radial-gradient(circle at 30% 30%, ${bezel.buttonRim}, ${bezel.buttonCore})`,
              }}
            />
            <span
              className="font-[family-name:var(--font-chakra)] text-[9px] tracking-[0.2em] group-hover:opacity-100"
              style={{ color: bezel.mute }}
            >
              SELECT
            </span>
          </button>
          <div className="text-center">
            <div className="font-mono text-[10px] tracking-[0.18em]" style={{ color: bezel.mute }}>
              USB-C
            </div>
            <div className="mx-auto mt-1 h-1.5 w-10 rounded-full" style={{ background: bezel.shadow }} />
          </div>
          <button
            type="button"
            aria-label="Auto-focus worst feed"
            onClick={onAuto}
            className="group flex flex-col items-center gap-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ffc857] focus-visible:ring-offset-0"
          >
            <span
              className="size-9 rounded-full shadow-[0_4px_0_#0c0a08] active:translate-y-0.5 active:shadow-none"
              style={{
                border: `1px solid ${bezel.buttonRim}`,
                background: `radial-gradient(circle at 30% 30%, ${bezel.buttonRim}, ${bezel.buttonCore})`,
              }}
            />
            <span
              className="font-[family-name:var(--font-chakra)] text-[9px] tracking-[0.2em]"
              style={{ color: bezel.mute }}
            >
              AUTO
            </span>
          </button>
        </div>
      </div>
      <p className="mt-3 px-2 text-center text-xs text-muted-foreground">
        320×240 twin of the Cheap Yellow Display. Amber P3 skin. SELECT cycles feeds. AUTO locks onto the worst window.
      </p>
    </div>
  );
}
