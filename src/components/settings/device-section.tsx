"use client";

import { useState } from "react";
import { FirmwareUpdater } from "@/components/firmware-updater";
import { Card, CardHeader, Icon, StatusPill } from "@/components/ui";
import { boardView } from "@/lib/boards";
import { PhoneCard } from "./phone-card";
import { SetupGuide } from "./setup-guide";
import { useBoards } from "./use-boards";
import { useServerNow } from "./use-server";

function BoardList() {
  const { status, at } = useBoards();
  const now = useServerNow(5000) ?? at;
  const devices = status?.devices ?? [];
  if (devices.length === 0) {
    return (
      <p className="text-sm text-dim">
        {status ? "No display has asked for readings since this server started. A new one appears here within a minute of its setup. Displays with very old software work, but do not show up." : "Looking for displays."}
      </p>
    );
  }
  return (
    <ul className="divide-y divide-line border-y border-line">
      {devices.map((device) => {
        const view = boardView(device, status?.staged ?? null, now);
        return (
          <li key={device.id} className="flex flex-wrap items-start gap-x-3 gap-y-2 py-3">
            <Icon name="chip" className="mt-0.5 text-dim" />
            <div className="min-w-0 flex-1 basis-52">
              <p className="t-num text-base break-all text-text">{device.id}</p>
              <p className="text-sm text-dim">{view.detail}</p>
            </div>
            <span className="t-num mt-0.5 text-sm text-dim">version {device.version}</span>
            <StatusPill state={view.state}>{view.word}</StatusPill>
          </li>
        );
      })}
    </ul>
  );
}

/** The screens themselves: the small displays, a phone, updates over Wi-Fi, and setting up a new one. */
export function DeviceSection() {
  const { status } = useBoards();
  const [guide, setGuide] = useState<boolean | null>(null);
  // With no display yet, the guide is what this page is for.
  const open = guide ?? (status !== null && status.devices.length === 0);
  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardHeader title="Your displays" description="The small displays that read from this server, most recent first." icon="chip" />
        <BoardList />
      </Card>
      <PhoneCard />
      <details
        className="group min-w-0 rounded-md border border-line bg-panel"
        open={open}
        onToggle={(event) => {
          if (event.currentTarget.open !== open) setGuide(event.currentTarget.open);
        }}
      >
        <summary className="flex cursor-pointer list-none items-start gap-2.5 rounded-md p-4 hover:bg-hover sm:p-5 [&::-webkit-details-marker]:hidden">
          <Icon name="plus" className="mt-0.5 text-dim" />
          <span className="min-w-0 flex-1">
            <span role="heading" aria-level={2} className="block font-heading text-lg leading-snug font-semibold text-text">
              Set up a new display
            </span>
            <span className="mt-0.5 block text-sm text-dim">Four steps, about ten minutes.</span>
          </span>
          <Icon name="chevron-down" className="mt-0.5 text-dim transition-transform group-open:rotate-180" />
        </summary>
        <div className="border-t border-line p-4 sm:p-5">
          <SetupGuide />
        </div>
      </details>
      <FirmwareUpdater />
    </div>
  );
}
