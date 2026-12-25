"use client";

import { useCallback, useDeferredValue, useMemo, useState } from "react";
import { useConfig } from "@/components/settings/use-config";
import { cydFace } from "@/lib/faces";
import { newSavedThemeId, SAVED_THEME_NAME_MAX, SAVED_THEMES_MAX } from "@/lib/saved-themes";
import { COLORWAYS, findThemePreset, resolveTheme, SAVED_THEME_PREFIX, screenTheme, THEME_ROLES, type ThemeSpec } from "@/lib/theme";
import type { Roles } from "@/lib/theme-tools";
import type { Look, SavedTheme } from "@/lib/types";

/** Stands in for a theme key while the look uses the palette in the editor. */
export const EDITING = "editing";
const EDIT_ID = "editing";

/** The palette in the editor. `id` is the saved theme it changes, or null for a new one. */
export type EditSession = {
  id: string | null;
  name: string;
  roles: Roles;
  /** Changed since it was opened or saved. */
  dirty: boolean;
  past: { name: string; roles: Roles }[];
};

const NO_THEMES: SavedTheme[] = [];
const UNDO_MAX = 60;
/** Dragging in a colour picker is one change, not fifty. */
const COALESCE_MS = 700;

export const rolesOf = (spec: Roles): Roles => Object.fromEntries(THEME_ROLES.map((role) => [role, spec[role]])) as Roles;
const same = (a: Look, b: Look) => a.face === b.face && a.theme === b.theme;

/** A name no saved palette has yet: "Dusk", then "Dusk 2". */
function freeName(name: string, saved: readonly SavedTheme[]): string {
  const base = name.trim().slice(0, SAVED_THEME_NAME_MAX).trim() || "My palette";
  const taken = new Set(saved.map((t) => t.name));
  let out = base;
  for (let i = 2; taken.has(out); i += 1) out = `${base.slice(0, SAVED_THEME_NAME_MAX - 1 - String(i).length).trim()} ${i}`;
  return out;
}

/** The look being tried on, the palette being edited, and saving both. Nothing reaches the screens before `apply`. */
export function useLook() {
  const { config, busy, faceKey, themeKey, customBg, customGlow, saveConfig } = useConfig();
  const saved = config?.savedThemes ?? NO_THEMES;
  const stored = useMemo<Look>(() => ({ face: faceKey, theme: themeKey }), [faceKey, themeKey]);

  const [draft, setDraft] = useState<Look | null>(null);
  const [before, setBefore] = useState<Look | null>(null);
  const [failed, setFailed] = useState(false);
  const [session, setSession] = useState<EditSession | null>(null);
  const [lastEdit, setLastEdit] = useState({ what: "", at: 0 });

  const look = draft ?? stored;
  const pending = draft !== null && !same(draft, stored);
  const editing = look.theme === EDITING;

  /** A palette as `face` paints it. Every key resolves, `EDITING` too. */
  const specFor = useCallback(
    (theme: string, face: string): ThemeSpec => {
      if (theme === EDITING && session) {
        const themes = [{ id: EDIT_ID, name: session.name || "Unnamed", roles: session.roles }];
        return screenTheme({ theme: SAVED_THEME_PREFIX + EDIT_ID, savedThemes: themes }, face);
      }
      return screenTheme({ theme, customBg, customGlow, savedThemes: saved }, face);
    },
    [customBg, customGlow, saved, session],
  );
  const themeName = (theme: string) =>
    theme === EDITING ? session?.name || "Unnamed" : resolveTheme({ theme, customBg, customGlow, savedThemes: saved }).name;

  const spec = useMemo(() => specFor(look.theme, look.face), [specFor, look.theme, look.face]);
  const cydSpec = useMemo(() => specFor(look.theme, cydFace(look.face)), [specFor, look.theme, look.face]);
  // The big preview may fall a frame behind a tap or a colour being dragged; the controls may not.
  // Face and palette travel together, so no face is ever drawn in the palette of the one before.
  const stage = useDeferredValue(useMemo(() => ({ face: look.face, spec, cydSpec }), [look.face, spec, cydSpec]));

  const choose = (next: Look) => {
    setFailed(false);
    setDraft(same(next, stored) ? null : next);
  };
  const revert = () => {
    setFailed(false);
    setDraft(null);
  };

  /** The stored list as it is now, not as this page last saw it: another tab may have added to it. */
  const latest = async (): Promise<SavedTheme[]> => {
    try {
      const res = await fetch("/api/config", { cache: "no-store" });
      const themes = res.ok ? ((await res.json()) as { savedThemes?: SavedTheme[] }).savedThemes : undefined;
      if (themes) return themes;
    } catch {
      // The save that follows reports the lost connection.
    }
    return saved;
  };

  const openSession = (next: Omit<EditSession, "dirty" | "past">) => setSession({ ...next, dirty: false, past: [] });

  /** The list with the edited palette in it, and the id it has there. */
  const withSession = async (asCopy: boolean, edit: EditSession) => {
    const themes = await latest();
    const at = asCopy ? -1 : themes.findIndex((t) => t.id === edit.id);
    if (at >= 0) {
      const others = themes.filter((_, i) => i !== at);
      const entry = { ...themes[at], name: freeName(edit.name, others), roles: edit.roles };
      return { entry, themes: themes.map((t, i) => (i === at ? entry : t)) };
    }
    const name = freeName(edit.name, themes);
    const entry = { id: newSavedThemeId(name, themes), name, roles: edit.roles };
    return { entry, themes: [...themes, entry] };
  };

  /** Puts the look on the screens, saving the edited palette on the way if the look uses it. */
  const apply = async (to: Look = look) => {
    if (busy) return false;
    const was = stored;
    let theme = to.theme;
    let ok: boolean;
    if (theme === EDITING && session) {
      const { entry, themes } = await withSession(false, session);
      theme = SAVED_THEME_PREFIX + entry.id;
      ok = await saveConfig({ savedThemes: themes, face: to.face, theme });
      if (ok) openSession(entry);
    } else {
      ok = await saveConfig({ face: to.face, theme });
    }
    setFailed(!ok);
    if (ok) {
      setDraft(null);
      setBefore(same(was, { face: to.face, theme }) ? null : was);
    }
    return ok;
  };

  /** Keeps the edited palette without putting it on the screens (unless it is already there). */
  const savePalette = async (asCopy = false) => {
    if (!session || busy) return false;
    const { entry, themes } = await withSession(asCopy, session);
    const ok = await saveConfig({ savedThemes: themes });
    setFailed(!ok);
    if (ok) {
      openSession(entry);
      const next = { face: look.face, theme: SAVED_THEME_PREFIX + entry.id };
      setDraft(same(next, stored) ? null : next);
    }
    return ok;
  };

  const removePalette = async (id: string) => {
    const themes = (await latest()).filter((t) => t.id !== id);
    const ok = await saveConfig({ savedThemes: themes });
    if (ok) {
      const key = SAVED_THEME_PREFIX + id;
      if (draft?.theme === key) setDraft(null);
      if (before?.theme === key) setBefore(null);
      if (session?.id === id) {
        setSession(null);
        if (editing) setDraft(null);
      }
    }
    return ok;
  };

  /**
   * Opens a palette in the editor. A saved one is changed in place, anything
   * else becomes a new palette. An ink-on-card colorway starts as its dark
   * match, because a palette of one's own has to work on every face.
   */
  const startFrom = (theme: string) => {
    const mine = saved.find((t) => theme === SAVED_THEME_PREFIX + t.id);
    if (mine) return openSession(mine);
    const preset = findThemePreset(theme);
    const spec = specFor(theme, "classic");
    openSession({ id: null, name: freeName(theme === "custom" ? "My palette" : (preset?.name ?? spec.name), saved), roles: rolesOf(spec) });
  };

  /** `what` names the control; repeated changes from one control are one undo step. */
  const edit = (what: string, patch: Partial<Pick<EditSession, "name" | "roles" | "id">>) => {
    const now = Date.now();
    const joined = what === lastEdit.what && now - lastEdit.at < COALESCE_MS;
    setLastEdit({ what, at: now });
    setSession((prev) => {
      const from = prev ?? { id: null, name: "My palette", roles: rolesOf(spec), dirty: false, past: [] };
      const past = joined && from.past.length ? from.past : [...from.past, { name: from.name, roles: from.roles }].slice(-UNDO_MAX);
      return { ...from, ...patch, past, dirty: true };
    });
    setFailed(false);
    setDraft({ face: look.face, theme: EDITING });
  };
  const undo = () => {
    setLastEdit({ what: "", at: 0 });
    setSession((prev) => {
      const back = prev?.past.at(-1);
      return prev && back ? { ...prev, ...back, past: prev.past.slice(0, -1) } : prev;
    });
  };

  return {
    ready: config !== null,
    busy,
    saved,
    full: saved.length >= SAVED_THEMES_MAX,
    stored,
    look,
    pending,
    editing,
    failed,
    before,
    session,
    /** What the big preview draws. */
    stage,
    specFor,
    themeName,
    choose,
    revert,
    apply,
    startFrom,
    openSession,
    edit,
    undo,
    savePalette,
    removePalette,
  };
}
export type LookApi = ReturnType<typeof useLook>;

/** A colorway that writes dark ink on a pale card, away from the face it was drawn for. */
export function isAdapted(theme: string, face: string): boolean {
  return COLORWAYS.some((c) => c.key === theme && c.inkOnPanel && c.face !== face);
}
