import type { ConfigFeed, ConfigPatch } from "./types";

/**
 * The title and feed fields the user changed that the server does not have yet.
 * Only what was changed is kept, and only that is sent: another tab may have
 * changed the rest, and an answer to an earlier save knows nothing of it.
 */
export type Edits = { title?: string; feeds: Record<string, Partial<ConfigFeed>> };

export const NO_EDITS: Edits = { feeds: {} };

/** `later` wins field by field. */
export function mergeEdits(first: Edits, later: Edits): Edits {
  const feeds = { ...first.feeds };
  for (const [id, patch] of Object.entries(later.feeds)) feeds[id] = { ...feeds[id], ...patch };
  return { ...first, ...later, feeds };
}

/** The edits whose feed still exists. */
export function editsFor(feeds: readonly { id: string }[], edits: Edits): Edits {
  const kept = Object.entries(edits.feeds).filter(([id]) => feeds.some((feed) => feed.id === id));
  return kept.length === Object.keys(edits.feeds).length ? edits : { ...edits, feeds: Object.fromEntries(kept) };
}

/** What to show: the server's answer with the edits it has not seen on top. */
export function withEdits<T extends { title: string; feeds: ConfigFeed[] }>({ title, feeds }: T, edits: Edits): { title: string; feeds: ConfigFeed[] } {
  return { title: edits.title ?? title, feeds: feeds.map((feed) => (edits.feeds[feed.id] ? { ...feed, ...edits.feeds[feed.id] } : feed)) };
}

/** The request body, or null when there is nothing to send. Edits of feed `dropId` are left out: it is about to go. */
export function editsPatch(edits: Edits, dropId?: string): ConfigPatch | null {
  const feeds = Object.entries(edits.feeds).flatMap(([id, patch]) => (id === dropId ? [] : [{ id, ...patch }]));
  if (edits.title === undefined && feeds.length === 0) return null;
  return { ...(edits.title === undefined ? {} : { title: edits.title }), ...(feeds.length ? { feeds } : {}) };
}
