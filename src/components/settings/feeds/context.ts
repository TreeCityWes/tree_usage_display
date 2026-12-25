"use client";

import { createContext, useContext } from "react";
import type { ProviderCheck } from "@/components/health";
import type { Readings } from "./use-readings";

/** What the parts of the feeds section share, beyond useConfig. */
export type FeedsContextValue = Pick<ProviderCheck, "check" | "checking"> & {
  /** Why the last check could not run at all. */
  checkError: string | null;
  readings: Readings | null;
  refresh: () => Promise<void>;
  /** The feed whose row is open. */
  openId: string | null;
  setOpenId: (id: string | null) => void;
  /** Opens a feed's row and moves to it. */
  reveal: (id: string) => void;
  /** Shows where Antigravity is read and moves there. */
  showAntigravity: () => void;
};

export const FeedsContext = createContext<FeedsContextValue | null>(null);

export function useFeeds(): FeedsContextValue {
  const value = useContext(FeedsContext);
  if (!value) throw new Error("useFeeds needs the feeds section above it.");
  return value;
}
