import { onlyKeys, SettingError } from "@/lib/setting-error";
import { THEME_ROLES } from "@/lib/theme";
import type { SavedTheme, SavedThemeRoles } from "@/lib/types";

export const SAVED_THEMES_MAX = 24;
export const SAVED_THEME_NAME_MAX = 24;
const ID_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;
export const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

/** Validates the whole saved-theme list strictly; throws SettingError. Hexes come back lower-case. */
export function parseSavedThemes(raw: unknown): SavedTheme[] {
  if (!Array.isArray(raw)) throw new SettingError("savedThemes must be a list.");
  if (raw.length > SAVED_THEMES_MAX) {
    throw new SettingError(`You can save at most ${SAVED_THEMES_MAX} themes. Delete one first.`);
  }
  const seen = new Set<string>();
  return raw.map((item, i) => {
    const where = `savedThemes[${i}]`;
    const { id, name: rawName, roles: rawRoles } = onlyKeys(item, ["id", "name", "roles"], where);
    if (typeof id !== "string" || !ID_RE.test(id)) {
      throw new SettingError(`${where}: id must be 1 to 40 lower-case letters, digits or dashes.`);
    }
    if (seen.has(id)) throw new SettingError(`${where}: the id "${id}" is used twice.`);
    seen.add(id);
    const name = typeof rawName === "string" ? rawName.trim() : "";
    if (!name || name.length > SAVED_THEME_NAME_MAX) {
      throw new SettingError(`${where}: name must be 1 to ${SAVED_THEME_NAME_MAX} characters.`);
    }
    const given = onlyKeys(rawRoles, THEME_ROLES, `${where}.roles`);
    const roles = {} as SavedThemeRoles;
    for (const role of THEME_ROLES) {
      const hex = given[role];
      if (typeof hex !== "string" || !HEX_COLOR_RE.test(hex)) {
        throw new SettingError(`${where}: roles.${role} must be a #rrggbb colour.`);
      }
      roles[role] = hex.toLowerCase();
    }
    return { id, name, roles };
  });
}

/** An unused id for a new theme, from its name. (crypto.randomUUID needs HTTPS, which a LAN page lacks.) */
export function newSavedThemeId(name: string, existing: readonly SavedTheme[]): string {
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 32) || "theme";
  const taken = new Set(existing.map((theme) => theme.id));
  if (!taken.has(base)) return base;
  let i = 2;
  while (taken.has(`${base}-${i}`)) i += 1;
  return `${base}-${i}`;
}
