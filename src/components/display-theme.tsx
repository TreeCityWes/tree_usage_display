"use client";

import { createContext, useContext, useLayoutEffect, useMemo, useSyncExternalStore, type CSSProperties, type ReactNode } from "react";
import { phosphor, themeFromWire, themeWireHex, type ThemeSpec } from "@/lib/theme";
import { shadeOn, UI_THEME_STORAGE, uiTheme, uiVars, type UiTheme } from "@/lib/ui-theme";

export function displayPalette(wire?: string) {
  const theme = themeFromWire(wire);
  return { ...phosphor, ...theme, well: theme.bg, ok: theme.glow };
}

type ThemeContext = { palette: ReturnType<typeof displayPalette>; ui: UiTheme };
const build = (wire?: string): ThemeContext => ({ palette: displayPalette(wire), ui: uiTheme(themeFromWire(wire)) });
const DisplayTheme = createContext<ThemeContext>(build());

/** The palette of the last themed page, so pages that never fetch a snapshot still match it. */
const listeners = new Set<() => void>();
function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}
function rememberedWire(): string | undefined {
  try {
    const saved = JSON.parse(localStorage.getItem(UI_THEME_STORAGE) ?? "null") as { wire?: unknown } | null;
    return typeof saved?.wire === "string" ? saved.wire : undefined;
  } catch {
    return undefined;
  }
}

type ProviderProps = {
  /** The payload's `th` string. */
  wire?: string;
  /** Or a theme object (settings previews). */
  theme?: ThemeSpec;
  /**
   * Theme the whole page instead of a wrapper: publishes on <html>, so the body,
   * toasts and dialogs match, and remembers the palette for the next load. Use
   * it once per page (AppShell does). Without a wire it keeps the remembered one.
   */
  root?: boolean;
  /** Wrapper class; without one the wrapper takes no part in layout. Ignored with `root`. */
  className?: string;
  style?: CSSProperties;
  children: ReactNode;
};

/**
 * Publishes a palette to everything inside: as `--ui-*` CSS variables (the
 * Tailwind colours `bg-panel`, `text-dim`, ... read them) and to the
 * `useDisplayPalette` / `useUiTheme` hooks.
 */
export function DisplayThemeProvider({ wire, theme, root = false, className, style, children }: ProviderProps) {
  const remembered = useSyncExternalStore(subscribe, rememberedWire, () => undefined);
  const given = theme ? themeWireHex(theme) : wire;
  const active = given ?? (root ? remembered : undefined);
  const value = useMemo(() => build(active), [active]);

  useLayoutEffect(() => {
    if (!root || given === undefined) return;
    const vars = uiVars(value.ui);
    const { style: page } = document.documentElement;
    for (const [k, v] of Object.entries(vars)) page.setProperty(k, v);
    page.colorScheme = value.ui.light ? "light" : "dark";
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", value.ui.tokens.bg);
    try {
      localStorage.setItem(UI_THEME_STORAGE, JSON.stringify({ wire: given, light: value.ui.light, vars }));
    } catch {
      // Private mode: the page is themed, it just will not be remembered.
    }
    listeners.forEach((cb) => cb());
  }, [root, given, value]);

  return (
    <DisplayTheme.Provider value={value}>
      {root ? (
        children
      ) : (
        <div
          className={className}
          style={{
            ...uiVars(value.ui),
            colorScheme: value.ui.light ? "light" : "dark",
            color: "var(--ui-ink-text)",
            ...(className ? null : { display: "contents" }),
            ...style,
          }}
        >
          {children}
        </div>
      )}
    </DisplayTheme.Provider>
  );
}

/** The raw palette, for canvas-like drawing. For ordinary UI use the Tailwind colours instead. */
export const useDisplayPalette = () => useContext(DisplayTheme).palette;

/**
 * Tokens for code that needs colour values, plus `ink(hex, min)`: any colour
 * (a feed's own, say) adjusted just enough to read on this theme's surfaces.
 * Use min 4.5 for text and 3 for marks and lines.
 */
export function useUiTheme() {
  const { ui } = useContext(DisplayTheme);
  return useMemo(() => {
    const { bg, panel, well, raised } = ui.tokens;
    return { ...ui, ink: (hex: string, min = 4.5) => shadeOn(hex, [bg, panel, well, raised], ui.light, min) };
  }, [ui]);
}
