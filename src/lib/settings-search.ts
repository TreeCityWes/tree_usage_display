/** Finds a control on the settings page from a few typed letters. The page supplies the entries, so the list is never out of date. */

export type SearchEntry = {
  /** Section key, the URL hash. */
  section: string;
  sectionLabel: string;
  /** The control's own label. */
  label: string;
  /** The card it sits in, when that is not the label itself. */
  context?: string;
  /** Hints, options and other words that should find it. */
  words?: string;
};

/** Words people use for the same thing. Any one of a group finds the others. */
const ALIKE: readonly string[][] = [
  ["dark", "light", "colour", "color", "theme", "palette", "skin"],
  ["dim", "night", "quiet", "sleep", "bedtime"],
  ["12-hour", "24-hour", "am", "pm", "clock"],
  ["rotate", "landscape", "portrait", "orientation", "sideways"],
  ["cyd", "esp32", "lcd", "board", "small display", "device"],
  ["firmware", "update", "ota", "flash", "upgrade"],
  ["export", "import", "backup", "restore", "download"],
  ["password", "account", "sign out", "logout", "log out", "session"],
  ["discord", "slack", "telegram", "ntfy", "webhook", "notification", "alerts", "destination"],
  ["key", "token", "credential", "secret"],
  ["phone", "qr", "tablet"],
  ["wifi", "network", "wireless"],
  ["obs", "stream", "overlay", "twitch"],
  ["refresh", "interval", "poll", "every"],
  ["demo", "fake", "recording", "sample"],
  ["face", "layout", "style", "look"],
];

const plain = (text: string) =>
  text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/wi-fi/g, "wifi");

/** 3 at the start of a word, 1 inside one, 0 when absent. */
function hit(text: string, token: string): number {
  const at = text.indexOf(token);
  if (at < 0) return 0;
  return new RegExp(`(^|[^a-z0-9])${token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`).test(text) ? 3 : 1;
}

/** The entries every typed word matches, best first; ties keep page order. */
export function searchSettings<T extends SearchEntry>(entries: readonly T[], query: string, max = 8): T[] {
  const tokens = plain(query).split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return [];
  const scored = entries.flatMap((entry, order) => {
    const label = plain(entry.label);
    const context = plain(`${entry.context ?? ""} ${entry.sectionLabel}`);
    const words = plain(entry.words ?? "");
    let score = label === tokens.join(" ") ? 20 : 0;
    for (const token of tokens) {
      const direct = Math.max(hit(label, token) * 4, hit(context, token) * 1.5, hit(words, token));
      // Two letters say too little to go looking for synonyms.
      const alike =
        direct || token.length < 2
          ? 0
          : ALIKE.filter((group) => group.some((word) => word === token || (token.length > 2 && word.startsWith(token))))
              .flat()
              .some((word) => hit(label, word) === 3 || hit(context, word) === 3)
            ? 0.75
            : 0;
      if (!direct && !alike) return [];
      score += direct || alike;
    }
    return [{ entry, order, score }];
  });
  return scored
    .sort((a, b) => b.score - a.score || a.order - b.order)
    .slice(0, max)
    .map(({ entry }) => entry);
}
