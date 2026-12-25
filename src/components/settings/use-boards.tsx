"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { FirmwareStatus } from "@/lib/boards";

type Boards = {
  /** Null until the first answer. */
  status: FirmwareStatus | null;
  setStatus: (status: FirmwareStatus) => void;
  /** When `status` arrived, epoch ms; ages are counted from here. */
  at: number;
};
const BoardsContext = createContext<Boards | null>(null);

const WATCHING_MS = 5000;
const IDLE_MS = 30_000;

/** The small displays and the waiting update, polled quickly while the Device section is open or an update is out. */
export function BoardsProvider({ watching, children }: { watching: boolean; children: ReactNode }) {
  const [state, setState] = useState<{ status: FirmwareStatus; at: number } | null>(null);
  const setStatus = useCallback((status: FirmwareStatus) => setState({ status, at: Date.now() }), []);
  const fast = watching || state?.status.staged?.armed === true;

  useEffect(() => {
    const load = async () => {
      try {
        const res = await fetch("/api/firmware", { cache: "no-store" });
        if (res.ok) setStatus((await res.json()) as FirmwareStatus);
      } catch {
        // Transient; the next round retries.
      }
    };
    const first = window.setTimeout(() => void load(), 0);
    const timer = window.setInterval(() => !document.hidden && void load(), fast ? WATCHING_MS : IDLE_MS);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(timer);
    };
  }, [fast, setStatus]);

  const value = useMemo(() => ({ status: state?.status ?? null, at: state?.at ?? 0, setStatus }), [state, setStatus]);
  return <BoardsContext.Provider value={value}>{children}</BoardsContext.Provider>;
}

export function useBoards(): Boards {
  const value = useContext(BoardsContext);
  if (!value) throw new Error("useBoards needs a <BoardsProvider> above it.");
  return value;
}
