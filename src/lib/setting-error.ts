/** A setting the user sent is not acceptable. The message is shown to them; routes answer 400. */
export class SettingError extends Error {}

/** `raw` as an object holding nothing but `keys`; throws SettingError naming `where` otherwise. */
export function onlyKeys(raw: unknown, keys: readonly string[], where: string): Record<string, unknown> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new SettingError(`${where} must be an object.`);
  }
  const extra = Object.keys(raw).find((key) => !keys.includes(key));
  if (extra !== undefined) {
    throw new SettingError(`${where} has an unknown field "${extra.slice(0, 40)}".`);
  }
  return raw as Record<string, unknown>;
}
