import { onlyKeys, SettingError } from "@/lib/setting-error";
import type { AlertPrefs, ClockPrefs, DevicePayload, Store } from "@/lib/types";

/** Clock and alert preferences: validation, defaults, and the forms the store keeps. */

export const DEFAULT_CLOCK: Required<ClockPrefs> = { h12: false, hideSeconds: false };

/** What the monitor has always sent: a feed going critical, and its recovery. */
export const DEFAULT_ALERT_PREFS: Required<AlertPrefs> = {
  telegramWeekly: false,
  telegramMorning: false,
  telegramEvening: false,
  telegramForecast: false,
  onWarn: false,
  onCrit: true,
  onRecover: true,
  onReset: false,
  onStale: false,
  quietHours: false,
  reminderMin: 0,
};
export const REMINDER_MIN = 5;
export const REMINDER_MAX = 1440;

/** The payload's `ck`; undefined at the default. */
export function clockCode(clock: ClockPrefs | undefined): DevicePayload["ck"] {
  if (clock?.h12) return clock.hideSeconds ? "12s" : "12";
  return clock?.hideSeconds ? "24s" : undefined;
}

/** The store's alert preferences with every default filled in. */
export function alertPrefs(store: Pick<Store, "alertPrefs">): Required<AlertPrefs> {
  return { ...DEFAULT_ALERT_PREFS, ...store.alertPrefs };
}

/** Validates the members present; throws SettingError. */
function parsePrefs<T extends object>(raw: unknown, defaults: Required<T>, where: string): Partial<T> {
  const body = onlyKeys(raw, Object.keys(defaults), where);
  for (const [key, value] of Object.entries(body)) {
    if (key === "reminderMin") {
      const ok = typeof value === "number" && Number.isInteger(value) &&
        (value === 0 || (value >= REMINDER_MIN && value <= REMINDER_MAX));
      if (!ok) {
        throw new SettingError(
          `${where}.reminderMin must be 0 (off) or a whole number of minutes from ${REMINDER_MIN} to ${REMINDER_MAX}.`,
        );
      }
    } else if (typeof value !== "boolean") {
      throw new SettingError(`${where}.${key} must be true or false.`);
    }
  }
  return body as Partial<T>;
}

export const parseClock = (raw: unknown) => parsePrefs<ClockPrefs>(raw, DEFAULT_CLOCK, "clock");
export const parseAlertPrefs = (raw: unknown) => parsePrefs<AlertPrefs>(raw, DEFAULT_ALERT_PREFS, "alertPrefs");

/** The members of `value` that differ from the defaults, or undefined when none do, so a default store stays as it was. */
export function nonDefault<T extends object>(value: T, defaults: Required<T>): T | undefined {
  const entries = Object.entries(value).filter(([key, v]) => v !== undefined && v !== defaults[key as keyof T]);
  return entries.length ? (Object.fromEntries(entries) as T) : undefined;
}
