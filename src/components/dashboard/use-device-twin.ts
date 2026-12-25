"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/** Mirrors the device: BOOT cycles screens locally, a long press toggles auto-rotate. */
export function useDeviceTwin(totalScreens: number) {
  const [screenIndex, setScreenIndex] = useState(0);
  const [autoCycle, setAutoCycle] = useState(false);
  // A manual flip parks auto-rotate for a while, same as the firmware's 30s hold.
  const manualHoldUntil = useRef(0);

  const hold = () => {
    manualHoldUntil.current = Date.now() + 30_000;
  };
  const next = useCallback(() => {
    hold();
    setScreenIndex((i) => (i + 1) % totalScreens);
  }, [totalScreens]);
  /** Opens one screen, as a tap on a feed does. */
  const select = useCallback((index: number) => {
    hold();
    setScreenIndex(index);
  }, []);

  const toggleAuto = useCallback(() => setAutoCycle((v) => !v), []);

  // Firmware CYCLE_MS: auto-rotate advances every 7s unless a manual flip parked it.
  useEffect(() => {
    if (!autoCycle) return;
    const id = window.setInterval(() => {
      if (Date.now() < manualHoldUntil.current) return;
      setScreenIndex((i) => (i + 1) % totalScreens);
    }, 7000);
    return () => window.clearInterval(id);
  }, [autoCycle, totalScreens]);

  return { screenIndex, autoCycle, next, select, toggleAuto };
}
