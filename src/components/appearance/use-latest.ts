"use client";

import { useLayoutEffect, useRef, type RefObject } from "react";

/** The newest value, for handlers that must keep their identity so memoized cards do not redraw. */
export function useLatest<T>(value: T): RefObject<T> {
  const ref = useRef(value);
  useLayoutEffect(() => {
    ref.current = value;
  });
  return ref;
}
