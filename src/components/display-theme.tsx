"use client";

import { createContext, useContext, type ReactNode } from "react";
import { phosphor, themeFromWire } from "@/lib/theme";

export function displayPalette(wire?: string) {
  const theme = themeFromWire(wire);
  return { ...phosphor, ...theme, well: theme.bg, ok: theme.glow };
}
const DisplayTheme = createContext(displayPalette());
export function DisplayThemeProvider({ wire, children }: { wire?: string; children: ReactNode }) {
  return <DisplayTheme.Provider value={displayPalette(wire)}>{children}</DisplayTheme.Provider>;
}
export const useDisplayPalette = () => useContext(DisplayTheme);
