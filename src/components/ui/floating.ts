"use client";

import { useEffect, useLayoutEffect, type RefObject } from "react";
import { placeFloating, type Align, type Side } from "@/lib/ui-place";

/** Escape handled here must not also close a dialog around the panel, hence capture and preventDefault. */
export function useEscape(active: boolean, onEscape: () => void) {
  useEffect(() => {
    if (!active) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      onEscape();
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [active, onEscape]);
}

/**
 * Puts a mounted panel in the top layer (popover API, where the browser has
 * it) and keeps it beside its anchor while the page scrolls or resizes.
 */
export function useFloating(panelRef: RefObject<HTMLElement | null>, anchorRef: RefObject<HTMLElement | null>, open: boolean, side: Side, align: Align) {
  useLayoutEffect(() => {
    const el = panelRef.current;
    if (!open || !el) return;
    el.showPopover?.();
    const place = () => {
      const target = anchorRef.current?.firstElementChild ?? anchorRef.current;
      if (!target) return;
      const at = placeFloating(
        target.getBoundingClientRect(),
        { width: el.offsetWidth, height: el.offsetHeight },
        { width: document.documentElement.clientWidth, height: window.innerHeight },
        { side, align },
      );
      el.style.left = `${at.left}px`;
      el.style.top = `${at.top}px`;
    };
    place();
    const sized = new ResizeObserver(place);
    sized.observe(el);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      sized.disconnect();
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [panelRef, anchorRef, open, side, align]);
}

export const FLOAT_CLASS =
  "ui-float fixed inset-auto z-50 m-0 block max-h-[calc(100dvh-16px)] max-w-[calc(100vw-16px)] overflow-auto rounded-md border border-edge bg-raised text-left font-sans font-normal normal-case tracking-normal whitespace-normal text-text shadow-float";
