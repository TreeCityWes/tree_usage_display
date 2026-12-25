"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { useUiTheme } from "@/components/display-theme";
import { Badge, Icon, Meter, providerIcon, StatusIcon, Switch, useToast } from "@/components/ui";
import { pill } from "@/components/insights/outlook";
import { DEVICE_FEEDS_MAX } from "@/lib/display";
import { feedOutlook, windowTone } from "@/lib/insights";
import { cn } from "@/lib/utils";
import type { ConfigFeed } from "../types";
import { useConfig } from "../use-config";
import { useFeeds } from "./context";
import { FeedEditor } from "./feed-editor";
import { dropIndex, fullOrder, moveItem, screenOrder, stepAside, type Extent } from "./order";
import { feedStatus } from "./status";

type RowProps = {
  feed: ConfigFeed;
  configured: boolean;
  offScreen: boolean;
  place: { at: number; of: number };
  onMove: (step: -1 | 1) => void;
  drag: { dragging: boolean; shift: number; moving: boolean };
  handle: { onPointerDown: (event: PointerEvent<HTMLButtonElement>) => void; onKeyDown: (event: KeyboardEvent) => void };
  helpId: string;
};

function FeedRow({ feed, configured, offScreen, place, onMove, drag, handle, helpId }: RowProps) {
  const { onFeed, providerStatus } = useConfig();
  const { readings, openId, setOpenId } = useFeeds();
  const { ink } = useUiTheme();
  const panelId = useId();
  const open = openId === feed.id;
  const snapshot = readings?.feeds.get(feed.id);
  const status = feedStatus(feed, { configured, health: providerStatus(feed.source), reading: snapshot, now: readings?.now ?? 0 });
  const hasReading = feed.enabled && snapshot !== undefined && Object.values(snapshot.windows).some((w) => w.metered && !w.idle);
  const pct = hasReading ? Math.round(snapshot.worstPct) : null;
  const muted = feed.ghost || snapshot?.stale === true;
  // The verdict in the dashboard's own words. A feed that is fine needs none.
  const outlook = pct === null || muted ? null : feedOutlook(snapshot!, readings!.now);
  const verdict = outlook && pill(outlook, readings!.now);
  const level = verdict?.state === "warn" || verdict?.state === "crit" ? { state: verdict.state, text: verdict.word } : null;

  // The bar is the fullest limit's, as the percent beside it is.
  const fullest = outlook?.windows.filter((w) => w.state !== "idle").reduce((a, b) => ((b.pct ?? 0) > (a.pct ?? 0) ? b : a));
  const tone = fullest && windowTone(snapshot!.windows[fullest.key], fullest);

  return (
    <li
      data-feed-row={feed.id}
      className={cn(
        "relative scroll-mt-4 border-b border-line bg-panel last:border-b-0 sm:first:rounded-t-md sm:last:rounded-b-md",
        drag.dragging ? "z-10 rounded-sm bg-raised shadow-float ring-1 ring-edge" : drag.moving && "transition-transform duration-150 motion-reduce:transition-none",
      )}
      style={drag.shift ? { transform: `translateY(${drag.shift}px)` } : undefined}
    >
      <div className="flex items-center gap-1 pr-3 sm:gap-2 sm:pr-4">
        <button
          type="button"
          data-feed-handle={feed.id}
          aria-label={`Move ${feed.label}`}
          aria-describedby={helpId}
          title="Drag to move"
          className={cn("grid h-14 w-10 shrink-0 touch-none place-items-center rounded-sm text-dim select-none hover:text-text focus-visible:-outline-offset-2", drag.dragging ? "cursor-grabbing" : "cursor-grab")}
          {...handle}
        >
          <Icon name="drag" />
        </button>
        <h4 className="min-w-0 flex-1">
          <button
            type="button"
            aria-expanded={open}
            aria-controls={open ? panelId : undefined}
            onClick={() => setOpenId(open ? null : feed.id)}
            className="flex min-h-14 w-full cursor-pointer items-center gap-2 rounded-sm sm:gap-3 py-2 text-left focus-visible:-outline-offset-2"
          >
            <span aria-hidden="true" className="h-9 w-1 shrink-0 rounded-full" style={{ background: feed.enabled ? ink(feed.color, 3) : "var(--ui-line)" }} />
            <Icon name={providerIcon(feed.source)} className="hidden text-dim sm:block" />
            <span className="min-w-0 flex-1">
              <span className="flex min-w-0 flex-wrap items-center gap-x-2">
                <span className={cn("min-w-0 text-base font-semibold [overflow-wrap:anywhere]", feed.enabled ? "text-text" : "text-dim")}>{feed.label}</span>
                {feed.enabled && offScreen && <Badge>Dashboard only</Badge>}
              </span>
              <span className={cn("mt-0.5 flex min-w-0 items-start gap-1.5 text-[0.8125rem] leading-snug font-normal", status.attention ? "text-text" : "text-dim")}>
                <StatusIcon state={status.state} size={14} label="" className="mt-px" />
                <span className="min-w-0">{status.text}</span>
              </span>
            </span>
            {pct !== null && (
              <span className="flex shrink-0 items-center gap-3">
                <span aria-hidden="true" className="hidden w-28 md:block lg:w-36">
                  <Meter label="" value={pct} warnAt={feed.warnAt} critAt={feed.critAt} level={tone} muted={muted} className="mb-0" />
                </span>
                <span className={cn("t-num flex min-w-11 flex-col items-end sm:min-w-14 md:w-36 text-lg leading-tight", muted ? "text-dim" : "text-text")}>
                  {pct}%
                  {level && (
                    <span className={cn("flex items-center gap-1 font-sans text-2xs font-semibold whitespace-nowrap", level.state === "warn" ? "text-warn" : "text-crit")}>
                      <Icon name={level.state} size={12} />
                      {level.text}
                    </span>
                  )}
                </span>
              </span>
            )}
            <Icon name="chevron-down" size={18} className={cn("text-dim transition-transform motion-reduce:transition-none", open && "rotate-180")} />
          </button>
        </h4>
        <Switch label={`Track ${feed.label}`} hideLabel checked={feed.enabled} onCheckedChange={(enabled) => onFeed(feed.id, { enabled })} />
      </div>
      {open && (
        <div id={panelId}>
          <FeedEditor feed={feed} configured={configured} onMove={onMove} place={place} />
        </div>
      )}
    </li>
  );
}

type Drag = { id: string; pointer: number; rows: Extent[]; from: number; to: number; dy: number };

/** Close enough to the top or bottom edge that the page should follow the finger. */
const EDGE = 90;

/** Feeds that can trade places: drag by the handle, or use the arrow keys on it. */
function SortableRows({ feeds, onOrder, rowProps, label }: {
  feeds: ConfigFeed[];
  label: string;
  onOrder: (ids: string[]) => void;
  rowProps: (feed: ConfigFeed) => { configured: boolean; offScreen: boolean };
}) {
  const list = useRef<HTMLUListElement>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [spoken, setSpoken] = useState("");
  const refocus = useRef<string | null>(null);
  const stop = useRef<(() => void) | null>(null);
  const helpId = useId();
  const ids = feeds.map((feed) => feed.id);

  const move = (id: string, to: number, focus = false) => {
    const from = ids.indexOf(id);
    if (from === to || to < 0 || to >= ids.length) return;
    if (focus) refocus.current = id;
    onOrder(moveItem(ids, from, to));
    setSpoken(`${feeds[from].label} is now ${to + 1} of ${ids.length}.`);
  };

  // Moving a row in the page can take the focus off its handle.
  const order = ids.join();
  useLayoutEffect(() => {
    if (refocus.current) list.current?.querySelector<HTMLElement>(`[data-feed-handle="${CSS.escape(refocus.current)}"]`)?.focus();
    refocus.current = null;
  }, [order]);

  useEffect(() => () => stop.current?.(), []);

  const start = (id: string) => (event: PointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0 || drag || !list.current) return;
    const handle = event.currentTarget;
    const pointer = event.pointerId;
    const from = ids.indexOf(id);
    const rows = [...list.current.children].map((row) => {
      const box = row.getBoundingClientRect();
      return { top: box.top, height: box.height };
    });
    const startY = event.clientY;
    const startScroll = window.scrollY;
    let y = startY;
    let live = false;
    let frame = 0;
    let current: Drag | null = null;
    handle.setPointerCapture(pointer);

    const update = () => {
      const dy = y - startY + window.scrollY - startScroll;
      if (!live && Math.abs(dy) < 5) return;
      live = true;
      current = { id, pointer, rows, from, to: dropIndex(rows, from, dy), dy };
      setDrag(current);
    };
    const follow = () => {
      const step = y < EDGE ? -8 : y > window.innerHeight - EDGE ? 8 : 0;
      if (live && step) {
        window.scrollBy(0, step);
        update();
      }
      frame = requestAnimationFrame(follow);
    };
    const end = (commit: boolean) => {
      stop.current = null;
      cancelAnimationFrame(frame);
      handle.removeEventListener("pointermove", onPointerMove);
      handle.removeEventListener("pointerup", onUp);
      handle.removeEventListener("lostpointercapture", onLost);
      document.removeEventListener("keydown", onKey, true);
      if (handle.hasPointerCapture(pointer)) handle.releasePointerCapture(pointer);
      setDrag(null);
      if (commit && current) move(id, current.to);
    };
    const onPointerMove = (e: globalThis.PointerEvent) => {
      y = e.clientY;
      update();
    };
    const onUp = () => end(true);
    // The browser took the gesture away, for a call or a system swipe.
    const onLost = () => end(false);
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      end(false);
    };
    handle.addEventListener("pointermove", onPointerMove);
    handle.addEventListener("pointerup", onUp);
    handle.addEventListener("lostpointercapture", onLost);
    document.addEventListener("keydown", onKey, true);
    stop.current = () => end(false);
    frame = requestAnimationFrame(follow);
  };

  return (
    <>
      <p id={helpId} hidden>
        Drag, or press the up and down arrow keys.
      </p>
      <p role="status" className="sr-only">
        {spoken}
      </p>
      <ul ref={list} aria-label={label} className="-mx-4 border-y border-line sm:mx-0 sm:rounded-md sm:border">
        {feeds.map((feed, i) => (
          <FeedRow
            key={feed.id}
            feed={feed}
            {...rowProps(feed)}
            helpId={helpId}
            place={{ at: i, of: feeds.length }}
            onMove={(step) => move(feed.id, i + step)}
            drag={{
              dragging: drag?.id === feed.id,
              moving: drag !== null,
              shift: !drag ? 0 : drag.id === feed.id ? drag.dy : stepAside(i, drag.from, drag.to, drag.rows[drag.from].height),
            }}
            handle={{
              onPointerDown: start(feed.id),
              onKeyDown: (event) => {
                const step = event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0;
                if (!step) return;
                event.preventDefault();
                move(feed.id, i + step, true);
              },
            }}
          />
        ))}
      </ul>
    </>
  );
}

/** What is tracked, in the order the screens use. */
export function FeedList({ tracked, configured }: { tracked: ConfigFeed[]; configured: readonly string[] }) {
  const { apiOnScreens, config, demo, feeds, saveConfig } = useConfig();
  const { readings } = useFeeds();
  const { toast } = useToast();
  /** The order on screen while it is being saved. */
  const [wanted, setWanted] = useState<string[] | null>(null);
  const next = useRef<string[] | null>(null);
  const saving = useRef(false);

  const all = feeds.map((feed) => feed.id);
  const place = (id: string) => (wanted ?? all).indexOf(id);
  const arranged = tracked.slice().sort((a, b) => place(a.id) - place(b.id));
  const ordered = screenOrder(
    arranged.map((feed) => {
      const windows = readings?.feeds.get(feed.id)?.windows;
      return { ...feed, longWindowOnly: windows ? !windows.hour.metered && !windows.day.metered && windows.week.metered : false };
    }),
    wanted !== null || config?.customOrder === true,
  );

  /** Shows the new order at once. Moves made while one is being saved go out together, after it. */
  const reorder = async (ids: string[]) => {
    const moved = new Set(ids);
    const queue = ids.slice();
    const visible = ordered.map((feed) => (moved.has(feed.id) ? queue.shift()! : feed.id));
    setWanted(visible);
    next.current = visible;
    if (saving.current) return;
    saving.current = true;
    let ok = true;
    while (ok && next.current) {
      const order = fullOrder(all, next.current);
      next.current = null;
      ok = await saveConfig({ order });
    }
    next.current = null;
    saving.current = false;
    setWanted(null);
    if (!ok) toast({ title: "The new order was not saved", detail: "The list is back as it was. Check the connection, then try again.", tone: "crit" });
  };

  const onScreen = new Set(readings?.device.f.map((feed) => feed.id));
  // Demo mode shows feeds of its own, and with room to spare a missing feed is only one the last answer predates.
  const full = !demo && onScreen.size >= DEVICE_FEEDS_MAX;
  const rowProps = (feed: ConfigFeed) => {
    const ready = configured.includes(feed.source) || feed.source === "manual";
    return { configured: ready, offScreen: full && ready && !onScreen.has(feed.id) && (feed.group !== "api" || apiOnScreens) };
  };

  return (
    <div className="flex flex-col gap-6">
      {(["sub", "api"] as const).map((group) => {
        const members = ordered.filter((feed) => feed.group === group);
        if (members.length === 0) return null;
        const title = group === "sub" ? "Subscriptions" : "API spend";
        const lit = members.filter((feed) => !feed.ghost);
        const dimmed = members.filter((feed) => feed.ghost);
        return (
          <section key={group} aria-label={`Your ${title}`}>
            <h3 className="mb-2 flex flex-wrap items-baseline gap-x-2 text-sm font-semibold text-text">
              {title}
              {group === "api" && !apiOnScreens && <span className="text-[0.8125rem] font-normal text-dim">On the dashboard only. Display settings keep it off the screens.</span>}
            </h3>
            {lit.length > 0 && <SortableRows feeds={lit} label={title} rowProps={rowProps} onOrder={(ids) => void reorder(ids)} />}
            {dimmed.length > 0 && (
              <div className={lit.length > 0 ? "mt-3" : undefined}>
                <p className="mb-1.5 text-[0.8125rem] text-dim">Dimmed, always last</p>
                <SortableRows feeds={dimmed} label={`${title}, dimmed`} rowProps={rowProps} onOrder={(ids) => void reorder(ids)} />
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}
