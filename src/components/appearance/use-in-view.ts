"use client";

import { useEffect, useState } from "react";

/** Whether the element is on screen, or within `margin` of it. False inside a hidden panel. */
export function useInView(el: Element | null, margin = "0px"): boolean {
  const [near, setNear] = useState(false);
  useEffect(() => {
    if (!el) return;
    const observer = new IntersectionObserver(([entry]) => setNear(entry.isIntersecting), { rootMargin: `${margin} 0px` });
    observer.observe(el);
    return () => observer.disconnect();
  }, [el, margin]);
  return near;
}

/*
 * One line for everything expensive to mount: whoever is at the front goes when
 * the browser is idle, and the next waits until that one is on screen. So a
 * gallery fills in card by card and a tap in between is answered at once.
 */
type Turn = () => void;
const line: Turn[] = [];
let waiting = false;

function whenIdle(cb: () => void) {
  if (typeof window.requestIdleCallback === "function") window.requestIdleCallback(cb, { timeout: 400 });
  else window.setTimeout(cb, 40);
}

function next() {
  waiting = false;
  line.shift()?.();
  if (line.length > 0) pump();
}
function pump() {
  if (waiting) return;
  waiting = true;
  whenIdle(next);
}

/** Calls back when it is this caller's turn; the result gives up the place. */
export function takeTurn(turn: Turn): () => void {
  line.push(turn);
  pump();
  return () => {
    const i = line.indexOf(turn);
    if (i >= 0) line.splice(i, 1);
  };
}
