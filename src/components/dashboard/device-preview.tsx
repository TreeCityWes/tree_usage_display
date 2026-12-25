"use client";

import { useId } from "react";
import { DeviceBezel } from "@/components/device-bezel";
import { ButtonLink, Icon } from "@/components/ui";
import type { DevicePayload } from "@/lib/types";
import type { useDeviceTwin } from "./use-device-twin";

type Props = {
  payload: DevicePayload | null;
  status: "loading" | "live" | "error";
  sweepKey: number;
  pollPulse: boolean;
  twin: ReturnType<typeof useDeviceTwin>;
  onRetry: () => void;
  open: boolean;
  onToggle: () => void;
};

/** What the little screen shows right now. Folds away. */
export function DevicePreview({ payload, status, sweepKey, pollPulse, twin, onRetry, open, onToggle }: Props) {
  const id = useId();
  return (
    <section aria-label="Device preview" className="rounded-md border border-line bg-panel">
      <div className="flex items-center">
        <h2 className="min-w-0 flex-1">
          <button type="button" aria-expanded={open} aria-controls={id} onClick={onToggle} className="flex min-h-12 w-full cursor-pointer items-center gap-2 rounded-md px-4 text-left font-heading text-base font-semibold text-text hover:bg-hover">
            <Icon name="chevron-right" size={16} className={open ? "rotate-90 text-dim transition-transform" : "text-dim transition-transform"} />
            Device preview
          </button>
        </h2>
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
              onSelectScreen={twin.select}
              onRetry={onRetry}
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
