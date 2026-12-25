"use client";

import Link from "next/link";
import { useSyncExternalStore, type FocusEvent, type ReactNode } from "react";
import { Icon, type IconName } from "@/components/ui/icon";
import { cn } from "@/lib/utils";

const ITEM =
  "relative flex h-13 min-w-0 flex-1 cursor-pointer flex-col items-center justify-center gap-1 rounded-sm px-1 text-2xs font-semibold text-dim select-none " +
  "hover:bg-hover hover:text-text active:bg-press landscape:h-11 landscape:flex-none landscape:flex-row landscape:gap-2 landscape:px-3.5 landscape:text-[0.8125rem]";

function Item({ icon, label, name, pressed, onClick }: { icon: IconName; label: string; name?: string; pressed?: boolean; onClick: () => void }) {
  return (
    <button type="button" aria-pressed={pressed} aria-label={name} onClick={onClick} className={cn(ITEM, pressed && "text-text")}>
      <Icon name={icon} size={20} className={pressed ? "text-glow" : undefined} />
      <span className="max-w-full truncate leading-none">{label}</span>
      {/* On or off, without relying on the colour of the icon. */}
      {pressed !== undefined && (
        <span aria-hidden="true" className={cn("absolute inset-x-3 bottom-0 h-0.5 rounded-full", pressed ? "bg-glow" : "bg-transparent")} />
      )}
    </button>
  );
}

function subscribeFullscreen(cb: () => void) {
  document.addEventListener("fullscreenchange", cb);
  return () => document.removeEventListener("fullscreenchange", cb);
}

/** Full screen, or null where the browser has no such thing for pages (iPhone Safari, an installed app). */
function useFullscreen(): boolean | null {
  return useSyncExternalStore(
    subscribeFullscreen,
    () => (document.fullscreenEnabled ? document.fullscreenElement !== null : null),
    () => null,
  );
}

function toggleFullscreen() {
  if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
  else void document.documentElement.requestFullscreen().catch(() => undefined);
}

export type ControlBarProps = {
  awake: boolean;
  onAwake: (on: boolean) => void;
  chime: boolean;
  onChime: (on: boolean) => void;
  onLook: () => void;
  /** Any use of the bar, so it does not leave in the middle of one. */
  onUse: () => void;
  /** Keyboard focus came in (true) or left. */
  onHold: (held: boolean) => void;
  /** One plain sentence under the buttons. */
  note?: ReactNode;
};

/**
 * The controls a tap brings up. They lie over the header rather than along the
 * bottom, so they cover the title and the clock and not a reading.
 */
export function ControlBar({ awake, onAwake, chime, onChime, onLook, onUse, onHold, note }: ControlBarProps) {
  const full = useFullscreen();
  const focus = (event: FocusEvent, held: boolean) => {
    if (held ? event.target.matches(":focus-visible") : !event.currentTarget.contains(event.relatedTarget)) onHold(held);
  };
  return (
    <div
      data-controls
      className="absolute inset-x-0 top-0 z-50 border-b border-line bg-raised font-sans pt-[env(safe-area-inset-top)] pr-[env(safe-area-inset-right)] pl-[env(safe-area-inset-left)] text-text shadow-float motion-safe:animate-[phone-bar_160ms_ease-out]"
      onClick={(event) => {
        event.stopPropagation();
        onUse();
      }}
      onFocus={(event) => focus(event, true)}
      onBlur={(event) => focus(event, false)}
    >
      <style>{"@keyframes phone-bar{from{transform:translateY(-100%)}}"}</style>
      <div role="toolbar" aria-label="Display controls" className="mx-auto flex max-w-3xl items-stretch justify-between gap-0.5 px-1 py-0.5">
        <Item icon="swatch" label="Look" name="Change the look of this phone" onClick={onLook} />
        <Item icon="sun" label="Stay awake" name="Keep the screen on" pressed={awake} onClick={() => onAwake(!awake)} />
        <Item icon="bell" label="Chime" name="Chime on alerts" pressed={chime} onClick={() => onChime(!chime)} />
        {full !== null && (
          <Item icon={full ? "shrink" : "expand"} label={full ? "Exit full" : "Full screen"} name={full ? "Leave full screen" : "Full screen"} onClick={toggleFullscreen} />
        )}
        <Link href="/" className={ITEM}>
          <Icon name="gauge" size={20} />
          <span className="max-w-full truncate leading-none">Dashboard</span>
        </Link>
      </div>
      {note && (
        <p role="status" className="border-t border-line px-4 py-2 text-center text-[0.8125rem] leading-snug text-dim">
          {note}
        </p>
      )}
    </div>
  );
}
