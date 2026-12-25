/** Finding things in the guide. Pure, so the matching can be tested. */

export type GuideEntry = {
  id: string;
  title: string;
  /** What kind of thing it is, shown beside the title: "Section", "Word". */
  kind: string;
  /** More text to match, never shown. */
  also: string;
};

const plain = (text: string) => text.toLowerCase().replace(/[’']/g, "").replace(/[^a-z0-9%$!-]+/g, " ").trim();

/** Entries that contain every word of the query, title matches first. */
export function findInGuide(entries: readonly GuideEntry[], query: string, max = 8): GuideEntry[] {
  const words = plain(query).split(" ").filter(Boolean);
  if (words.length === 0) return [];
  return entries
    .map((entry, i) => {
      const title = plain(entry.title);
      const all = ` ${title} ${plain(entry.also)}`;
      if (!words.every((w) => all.includes(w))) return null;
      const whole = title === words.join(" ") ? 4 : 0;
      const inTitle = words.filter((w) => ` ${title}`.includes(` ${w}`)).length / words.length;
      return { entry, i, score: whole + 2 * inTitle };
    })
    .filter((hit) => hit !== null)
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .slice(0, max)
    .map(({ entry }) => entry);
}
