"use client";

import { useId } from "react";
import { DeviceBezel } from "@/components/device-bezel";
import { ButtonLink, Icon, IconButton } from "@/components/ui";
import type { DevicePayload } from "@/lib/types";
import type { useDeviceTwin } from "./use-device-twin";

type Props = {
  payload: DevicePayload | null;
  status: "loading" | "live" | "error";
  sweepKey: number;
  pollPulse: boolean;
  twin: ReturnType<typeof useDeviceTwin>;
  screens: number;
  open: boolean;
  onToggle: () => void;
};

/** What the little screen shows right now. Folds away. */
export function DevicePreview({ payload, status, sweepKey, pollPulse, twin, screens, open, onToggle }: Props) {
  const id = useId();
  return (
    <section aria-label="Device preview" className="rounded-md border border-line bg-panel">
      <div className="flex items-center gap-1 pr-2">
        <h2 className="min-w-0 flex-1">
          <button type="button" aria-expanded={open} aria-controls={id} onClick={onToggle} className="flex min-h-12 w-full cursor-pointer items-center gap-2 rounded-md px-4 text-left font-heading text-base font-semibold text-text hover:bg-hover">
            <Icon name="chevron-right" size={16} className={open ? "rotate-90 text-dim transition-transform" : "text-dim transition-transform"} />
            Device preview
          </button>
        </h2>
        {open && screens > 1 && (
          <>
            <IconButton icon={twin.autoCycle ? "pause" : "play"} label={twin.autoCycle ? "Stop turning pages" : "Turn pages by itself"} aria-pressed={twin.autoCycle} onClick={twin.toggleAuto} />
            <IconButton icon="chevron-right" label="Next page" onClick={twin.next} />
          </>
        )}
      </div>
      <div id={id} hidden={!open} className="border-t border-line p-4">
        {open && (
          <>
            <DeviceBezel
              payload={payload}
              status={status}
              sweepKey={sweepKey}
              pollPulse={pollPulse}
              screenIndex={twin.screenIndex}
              autoCycle={twin.autoCycle}
              onBoot={twin.next}
              onBootLong={twin.toggleAuto}
            />
            <ButtonLink href="/display" target="_blank" variant="quiet" size="sm" iconEnd="external" className="mt-3" block>
              Open the full-screen display
            </ButtonLink>
          </>
        )}
      </div>
    </section>
  );
}
