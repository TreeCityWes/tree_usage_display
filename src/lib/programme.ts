import { FACE_KEYS, findFace, isValidFaceKey } from "@/lib/faces";
import { hhmmToMinutes } from "@/lib/quotas";
import { onlyKeys, SettingError } from "@/lib/setting-error";
import { DEFAULT_THEME_KEY, isValidThemeKey } from "@/lib/theme";
import type { Look, Programme, SavedTheme, Store } from "@/lib/types";

/** Slots or items in one programme. */
export const PROGRAMME_MAX = 8;
export const ROTATE_MIN_MAX = 1440;

const MINUTE_MS = 60_000;

type LookStore = Pick<Store, "face" | "theme" | "programme" | "demo">;

function localMinutes(at: number): number {
  const d = new Date(at);
  return d.getHours() * 60 + d.getMinutes();
}

/**
 * Minutes since local midnight, never running backwards. When daylight saving
 * ends the clock repeats an hour; during the repeat this stays at the furthest
 * minute already reached, so a slot that started does not end and start again.
 * (When it begins, the clock skips an hour and a slot inside it starts at once.)
 */
function scheduleMinutes(now: number): number {
  const d = new Date(now);
  // An ambiguous local time resolves to its first occurrence, so this is only
  // a minute or more before `now` during the repeated hour.
  const first = new Date(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes()).getTime();
  let minutes = localMinutes(now);
  for (let t = first + MINUTE_MS; t <= now; t += MINUTE_MS) minutes = Math.max(minutes, localMinutes(t));
  return minutes;
}

/**
 * The face and theme in effect at `now`: the programme's entry, or the stored
 * look when it is off. Pure and derived from the clock alone, so every screen
 * agrees and a restart changes nothing. Demo mode keeps the stored look.
 *
 * Uses the local time zone of whoever runs it. In a browser that may not be the
 * server's; `look` in GET /api/config is the server's own answer.
 */
export function activeLook(store: LookStore, now: number): Look {
  const stored = { face: findFace(store.face).key, theme: store.theme ?? DEFAULT_THEME_KEY };
  const programme = store.demo ? undefined : store.programme;
  let entry: Look | undefined;

  if (programme?.mode === "schedule") {
    const minutes = scheduleMinutes(now);
    const slots = programme.slots
      .map((slot) => ({ slot, start: hhmmToMinutes(slot.start) ?? 0 }))
      .sort((a, b) => a.start - b.start);
    // Before the first slot of the day, yesterday's last one still holds.
    entry = (slots.filter((s) => s.start <= minutes).at(-1) ?? slots.at(-1))?.slot;
  } else if (programme?.mode === "rotate" && programme.items.length > 0) {
    // Counted on the local clock, so a daily rotation turns over at local midnight.
    const local = Math.floor(now / MINUTE_MS) - new Date(now).getTimezoneOffset();
    entry = programme.items[Math.floor(local / programme.everyMin) % programme.items.length];
  }
  return entry ? { face: findFace(entry.face).key, theme: entry.theme } : stored;
}

function parseLook(raw: Record<string, unknown>, where: string, savedThemes: SavedTheme[] | undefined): Look {
  if (typeof raw.face !== "string" || !isValidFaceKey(raw.face)) {
    throw new SettingError(`${where}: face must be one of: ${FACE_KEYS.join(", ")}.`);
  }
  if (typeof raw.theme !== "string" || !isValidThemeKey(raw.theme, savedThemes)) {
    throw new SettingError(`${where}: theme must be a preset key, "custom", or a saved theme ("saved:<id>").`);
  }
  return { face: raw.face, theme: raw.theme };
}

function parseEntries(raw: unknown, name: string): unknown[] {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > PROGRAMME_MAX) {
    throw new SettingError(`programme.${name} must list 1 to ${PROGRAMME_MAX} entries.`);
  }
  return raw;
}

/** Validates a programme strictly; throws SettingError. Slots come back in start order. */
export function parseProgramme(raw: unknown, savedThemes: SavedTheme[] | undefined): Programme {
  const mode = (raw as { mode?: unknown } | null)?.mode;
  if (mode === "off") {
    onlyKeys(raw, ["mode"], "programme");
    return { mode };
  }
  if (mode === "schedule") {
    const body = onlyKeys(raw, ["mode", "slots"], "programme");
    const slots = parseEntries(body.slots, "slots").map((item, i) => {
      const where = `programme.slots[${i}]`;
      const slot = onlyKeys(item, ["start", "face", "theme"], where);
      if (typeof slot.start !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(slot.start)) {
        throw new SettingError(`${where}: start must be a 24-hour time like "07:30".`);
      }
      return { start: slot.start, ...parseLook(slot, where, savedThemes) };
    });
    if (new Set(slots.map((slot) => slot.start)).size !== slots.length) {
      throw new SettingError("programme.slots: two slots start at the same time.");
    }
    return { mode, slots: slots.sort((a, b) => (a.start < b.start ? -1 : 1)) };
  }
  if (mode === "rotate") {
    const body = onlyKeys(raw, ["mode", "everyMin", "items"], "programme");
    const { everyMin } = body;
    if (typeof everyMin !== "number" || !Number.isInteger(everyMin) || everyMin < 1 || everyMin > ROTATE_MIN_MAX) {
      throw new SettingError(`programme.everyMin must be a whole number of minutes from 1 to ${ROTATE_MIN_MAX}.`);
    }
    const items = parseEntries(body.items, "items").map((item, i) => {
      const where = `programme.items[${i}]`;
      return parseLook(onlyKeys(item, ["face", "theme"], where), where, savedThemes);
    });
    return { mode, everyMin, items };
  }
  throw new SettingError('programme.mode must be "off", "schedule" or "rotate".');
}

/**
 * After saved themes change: a `theme` or programme entry that points at a
 * deleted one falls back to the default theme. Returns the same store when
 * nothing pointed at a deleted theme.
 */
export function dropMissingThemes<S extends Pick<Store, "theme" | "programme" | "savedThemes">>(store: S): S {
  const ok = (key: string) => isValidThemeKey(key, store.savedThemes);
  const fix = <T extends Look>(look: T): T => (ok(look.theme) ? look : { ...look, theme: DEFAULT_THEME_KEY });
  let next = store;
  if (store.theme !== undefined && !ok(store.theme)) next = { ...next, theme: DEFAULT_THEME_KEY };
  const { programme } = store;
  if (programme?.mode === "schedule" && !programme.slots.every((slot) => ok(slot.theme))) {
    next = { ...next, programme: { ...programme, slots: programme.slots.map(fix) } };
  } else if (programme?.mode === "rotate" && !programme.items.every((item) => ok(item.theme))) {
    next = { ...next, programme: { ...programme, items: programme.items.map(fix) } };
  }
  return next;
}

