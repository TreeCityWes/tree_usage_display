"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { ServerInfo } from "@/lib/day-clock";
import { cydFace } from "@/lib/faces";
import { screenTheme, type ThemeSpec } from "@/lib/theme";
import type { Look } from "@/lib/types";
import { useConfig } from "./use-config";

type Server = {
  /** Null until the first answer. */
  info: ServerInfo | null;
  /** This browser's clock when `info` arrived. */
  received: number;
  refresh: () => Promise<void>;
};
const ServerContext = createContext<Server | null>(null);

const STALE_MS = 5 * 60_000;

/** The server's clock and addresses, shared by the sections that need them. */
export function ServerProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<{ info: ServerInfo; received: number } | null>(null);
  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/api/config/server", { cache: "no-store" });
      if (!res.ok) return;
      const info = (await res.json()) as ServerInfo;
      setState({ info, received: Date.now() });
    } catch {
      // Sections say "server time" without the time until the next try.
    }
  }, []);
  useEffect(() => {
    const first = window.setTimeout(() => void refresh(), 0);
    const look = () => {
      if (!document.hidden) void refresh();
    };
    const timer = window.setInterval(look, STALE_MS);
    document.addEventListener("visibilitychange", look);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", look);
    };
  }, [refresh]);
  const value = useMemo(() => ({ info: state?.info ?? null, received: state?.received ?? 0, refresh }), [state, refresh]);
  return <ServerContext.Provider value={value}>{children}</ServerContext.Provider>;
}

export function useServer(): Server {
  const value = useContext(ServerContext);
  if (!value) throw new Error("useServer needs a <ServerProvider> above it.");
  return value;
}

/** The server's time right now, epoch ms, ticking every `every` ms. Null until it is known. */
export function useServerNow(every = 10_000): number | null {
  const { info, received } = useServer();
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const run = () => {
      if (!document.hidden) setTick(Date.now());
    };
    const timer = window.setInterval(run, every);
    document.addEventListener("visibilitychange", run);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", run);
    };
  }, [every]);
  return info ? info.now + Math.max(0, tick - received) : null;
}

/**
 * What the screens show right now: the look schedule's entry while one runs,
 * else the face and palette picked under Appearance. `theme` is the palette the
 * small display and these web pages use.
 */
export function useShownLook(): { look: Look; theme: ThemeSpec } {
  const { config, customBg, customGlow, demo, faceKey, themeKey } = useConfig();
  const { info } = useServer();
  const running = !demo && config?.programme && config.programme.mode !== "off";
  const look = (running && (info?.look ?? config?.look)) || { face: faceKey, theme: themeKey };
  const theme = screenTheme({ theme: look.theme, customBg, customGlow, savedThemes: config?.savedThemes }, cydFace(look.face));
  return { look, theme };
}
