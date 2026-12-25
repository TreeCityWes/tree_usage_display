/** The Feeds section of the settings. */
export const FEEDS_HREF = "/config#feeds";

/** The settings of one feed, named by its id or by the provider it reads. */
export const feedSettingsHref = (feed: string) => `/config?feed=${encodeURIComponent(feed)}#feeds`;

/** The feed such a link means, or null when there is no link or no such feed. */
export function linkedFeed(feeds: readonly { id: string; source: string }[], search: string): string | null {
  const wanted = new URLSearchParams(search).get("feed");
  if (!wanted) return null;
  return (feeds.find((feed) => feed.id === wanted) ?? feeds.find((feed) => feed.source === wanted))?.id ?? null;
}
