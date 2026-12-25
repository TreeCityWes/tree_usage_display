"use client";

import { useCallback, useEffect, useMemo, useRef, type MouseEvent, type PointerEvent } from "react";
import { swipeStep } from "@/lib/phone-look";

const HOLD_MS = 550;
/** A finger wanders this far while it presses. */
const SLOP_PX = 10;

type Press = { id: number; x: number; y: number; at: number; timer: number; moved: boolean };

type Options = {
  /** 1 is the next page, -1 the one before. */
  onSwipe: (step: 1 | -1) => void;
  onHold: () => void;
  /** Sideways travel while a finger is down, px; null when it has let go. */
  onDrag: (dx: number | null) => void;
};

/**
 * Swipe and press-and-hold on the whole display, in front of a face that has
 * its own taps. The face keeps every plain tap: only a press that turned into a
 * swipe or a hold has its click swallowed. Anything marked `data-controls` is
 * left alone.
 */
export function useStageGestures(options: Options) {
  const latest = useRef(options);
  useEffect(() => {
    latest.current = options;
  });
  const press = useRef<Press | null>(null);
  const swallow = useRef(false);

  const end = useCallback(() => {
    if (!press.current) return;
    window.clearTimeout(press.current.timer);
    if (press.current.moved) latest.current.onDrag(null);
    press.current = null;
  }, []);
  useEffect(() => end, [end]);

  return useMemo(
    () => ({
      onPointerDownCapture(event: PointerEvent) {
        swallow.current = false;
        // A second finger is a pinch, not a swipe.
        if (press.current) return end();
        if (event.button !== 0 || (event.target as Element).closest("[data-controls]")) return;
        const timer = window.setTimeout(() => {
          swallow.current = true;
          end();
          latest.current.onHold();
        }, HOLD_MS);
        press.current = { id: event.pointerId, x: event.clientX, y: event.clientY, at: event.timeStamp, timer, moved: false };
      },
      onPointerMoveCapture(event: PointerEvent) {
        const p = press.current;
        if (!p || p.id !== event.pointerId) return;
        const dx = event.clientX - p.x;
        const dy = event.clientY - p.y;
        if (!p.moved && Math.hypot(dx, dy) <= SLOP_PX) return;
        p.moved = true;
        swallow.current = true;
        window.clearTimeout(p.timer);
        latest.current.onDrag(Math.abs(dx) > Math.abs(dy) ? dx : 0);
      },
      onPointerUpCapture(event: PointerEvent) {
        const p = press.current;
        if (!p || p.id !== event.pointerId) return;
        const step = p.moved ? swipeStep(event.clientX - p.x, event.clientY - p.y, event.timeStamp - p.at) : 0;
        end();
        if (step !== 0) latest.current.onSwipe(step);
      },
      onPointerCancelCapture: end,
      onClickCapture(event: MouseEvent) {
        // `detail` 0 is a click from the keyboard, which no gesture ever made.
        if (!swallow.current || event.detail === 0) return;
        swallow.current = false;
        event.preventDefault();
        event.stopPropagation();
      },
      // A long press on a phone also asks for a context menu, which would cover the picker it opens.
      onContextMenu(event: MouseEvent) {
        if ((event.nativeEvent as globalThis.PointerEvent).pointerType !== "mouse") event.preventDefault();
      },
    }),
    [end],
  );
}
