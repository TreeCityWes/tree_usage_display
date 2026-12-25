"use client";

import { useState, type RefObject } from "react";
import { Badge, Button, Card, CardHeader, Icon, type IconName, providerIcon } from "@/components/ui";
import { matchesSearch, PROVIDER_GUIDES, type ProviderGuide } from "../providers";
import { useConfig } from "../use-config";
import { useFeeds } from "./context";
import { CreateFeed, draftFor } from "./create-feed";
import { FEED_TEMPLATES, type FeedTemplate } from "./manual";
import { ProviderSetup } from "./provider-setup";

function Tile({ icon, name, text, badge, onClick }: { icon: IconName; name: string; text: string; badge?: "added" | "unofficial" | "untested"; onClick: () => void }) {
  return (
    <li>
      <button
        type="button"
        onClick={onClick}
        className="flex h-full min-h-16 w-full cursor-pointer items-center gap-3 rounded-md border border-line bg-well px-3 py-2.5 text-left transition-colors hover:border-edge hover:bg-raised"
      >
        <Icon name={icon} size={22} className="text-dim" />
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold text-text">{name}</span>
          <span className="block text-[0.8125rem] leading-snug text-dim">{text}</span>
        </span>
        {badge === "added" ? <Badge tone="ok" icon="check">Added</Badge> : badge === "untested" ? <Badge>Untested</Badge> : badge === "unofficial" ? <Badge>Unofficial</Badge> : null}
        {badge !== "added" && <Icon name="plus" size={18} className="text-dim" />}
      </button>
    </li>
  );
}

const GROUPS = [
  { key: "plan", title: "Subscription plans", note: "How much of a plan's limits is used." },
  { key: "spend", title: "API spend", note: "Dollars spent, or prepaid credit left." },
] as const;

/** Everything that can be tracked, to pick from. */
export function ProviderGallery({ search, isTracked }: { search: RefObject<HTMLInputElement | null>; isTracked: (guide: ProviderGuide) => boolean }) {
  const { feeds, setFeedDraft } = useConfig();
  const { reveal, showAntigravity } = useFeeds();
  const [query, setQuery] = useState("");
  const [guide, setGuide] = useState<ProviderGuide | null>(null);
  const [template, setTemplate] = useState<FeedTemplate | null>(null);

  const pick = (item: ProviderGuide) => {
    if (isTracked(item)) {
      const feed = feeds.find(({ source }) => source === item.sources[0]);
      if (feed) reveal(feed.id);
    } else if (item.access === "agy") showAntigravity();
    else setGuide(item);
  };
  const found = PROVIDER_GUIDES.filter((item) => matchesSearch(query, item.name, item.brief, item.search));
  const templates = FEED_TEMPLATES.filter((item) => matchesSearch(query, item.title, item.description, "own manual custom script"));
  // Something with no collector can still be tracked by hand.
  const nothing = found.length === 0 && templates.length === 0;
  const start = (item: FeedTemplate) => {
    setFeedDraft(draftFor(item));
    setTemplate(item);
  };

  return (
    <Card>
      <CardHeader title="Add a provider" description="Pick what you use. Each one is set up step by step." icon="plus" />
      <div className="relative">
        <Icon name="search" size={18} className="pointer-events-none absolute top-[11px] left-3 text-dim" />
        <input
          ref={search}
          type="search"
          aria-label="Search providers"
          placeholder="Search, such as Claude or Gemini"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          className="h-10 w-full min-w-0 scroll-mt-24 rounded-sm border border-edge bg-well pr-3 pl-10 text-base text-text placeholder:text-dim focus-visible:border-focus focus-visible:outline-offset-0 sm:text-sm"
        />
      </div>
      <p role="status" className="sr-only">
        {query && `${found.length + templates.length} found`}
      </p>

      {GROUPS.map(({ key, title, note }) => {
        const items = found.filter((item) => item.group === key);
        if (items.length === 0) return null;
        const sorted = [...items.filter((item) => !isTracked(item)), ...items.filter(isTracked)];
        return (
          <section key={key} aria-label={title} className="mt-6">
            <h3 className="text-sm font-semibold text-text">{title}</h3>
            <p className="text-[0.8125rem] text-dim">{note}</p>
            <ul className="mt-2.5 grid gap-2 sm:grid-cols-2">
              {sorted.map((item) => (
                <Tile
                  key={item.key}
                  icon={providerIcon(item.sources[0])}
                  name={item.name}
                  text={item.brief}
                  badge={isTracked(item) ? "added" : item.untested ? "untested" : item.unofficial ? "unofficial" : undefined}
                  onClick={() => pick(item)}
                />
              ))}
            </ul>
          </section>
        );
      })}
      {templates.length > 0 && (
        <section aria-label="Your own numbers" className="mt-6">
          <h3 className="text-sm font-semibold text-text">Your own numbers</h3>
          <p className="text-[0.8125rem] text-dim">Anything a script or you can count, shown like the rest.</p>
          <ul className="mt-2.5 grid gap-2 sm:grid-cols-2">
            {templates.map((item) => (
              <Tile key={item.key} icon="tally" name={item.title} text={item.description} onClick={() => start(item)} />
            ))}
          </ul>
        </section>
      )}
      {nothing && (
        <div className="mt-6 flex flex-col items-start gap-3 text-sm">
          <p className="max-w-prose text-text">
            There is no reader for “{query.trim()}”. You can still track it if a script can count its use.
          </p>
          <Button icon="plus" onClick={() => start(FEED_TEMPLATES[FEED_TEMPLATES.length - 1])}>
            Track your own number
          </Button>
        </div>
      )}

      {guide && <ProviderSetup guide={guide} onClose={() => setGuide(null)} />}
      {template && <CreateFeed template={template} onClose={() => setTemplate(null)} />}
    </Card>
  );
}
