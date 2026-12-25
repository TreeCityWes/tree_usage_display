"use client";

import { Button, InfoTip, Popover, Segmented, Switch } from "@/components/ui";
import { WINDOW_KEYS } from "@/lib/types";
import { cn } from "@/lib/utils";
import { FeedCard, FeedRow } from "./feed-card";
import { arrange, grouped, type Entry, type SortKey } from "./glance";
import type { DashboardPrefs } from "./prefs";

export const SORTS: { value: SortKey; label: string }[] = [
  { value: "order", label: "Your order" },
  { value: "urgent", label: "Most urgent" },
  { value: "reset", label: "Next reset" },
];

/** Every row is full: threes, and pairs at the end where the count does not divide (5 is 3 and 2, 4 is 2 and 2). */
function span(i: number, n: number): string {
  if (n === 1) return "@[41rem]:col-span-2 @[62rem]:col-span-6";
  const pairs = n === 2 ? 2 : [0, 4, 2][n % 3];
  return cn("@[41rem]:@max-[62rem]:last:odd:col-span-2", i >= n - pairs ? "@[62rem]:col-span-3" : "@[62rem]:col-span-2");
}

type Props = {
  list: Entry[];
  now: number;
  prefs: DashboardPrefs;
  onPrefs: (change: Partial<DashboardPrefs>) => void;
  onOpen: (href: string) => void;
  className?: string;
};

export function FeedsSection({ list, now, prefs, onPrefs, onOpen, className }: Props) {
  const groups = grouped(arrange(list, prefs.sort, now), prefs.group);
  const both = list.some((e) => e.feed.group === "api") && list.some((e) => e.feed.group !== "api");
  const columns = WINDOW_KEYS.filter((key) => list.some((e) => e.feed.windows[key].metered));
  const compact = prefs.density === "compact";
  return (
    <section aria-labelledby="feeds-title" className={cn("min-w-0", className)}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
        <h2 id="feeds-title" className="flex items-center gap-1 font-heading text-xl font-semibold text-text">
          Feeds
          <InfoTip label="How to read the bars">
            The bar is what you have used. The upright mark is how much of the time has gone: past the mark, a limit runs out early; just short of it is tight; well short is on track. The two ticks below are your warning and critical levels.
          </InfoTip>
        </h2>
        <div className={cn("flex min-w-0 items-center gap-2", list.length < 2 && "hidden")}>
          <Segmented label="Sort feeds" hideLabel options={SORTS} value={prefs.sort} onValueChange={(sort) => onPrefs({ sort })} />
          <Popover label="View" trigger={<Button variant="quiet" icon="sliders" className="-mr-3 px-3"><span className="max-sm:sr-only">View</span></Button>} className="w-72">
            <div className="flex flex-col gap-4">
              <Segmented
                label="Size"
                block
                options={[{ value: "comfortable", label: "Comfortable" }, { value: "compact", label: "Compact" }]}
                value={prefs.density}
                onValueChange={(density) => onPrefs({ density })}
              />
              {both && (
                <Switch
                  label="Separate paid feeds"
                  hint="Plans first, then feeds you pay for by use."
                  checked={prefs.group}
                  onCheckedChange={(group) => onPrefs({ group })}
                />
              )}
            </div>
          </Popover>
        </div>
      </div>

      <div className="flex flex-col gap-6">
        {groups.map((group) => (
          <div key={group.key}>
            {group.title && <h3 className="mb-2 text-sm font-medium text-dim">{group.title}</h3>}
            {compact ? (
              <div className="@container">
                <ul className="divide-y divide-line rounded-md border border-line bg-panel">
                  {group.list.map((entry) => (
                    <FeedRow key={entry.feed.id} entry={entry} now={now} onOpen={onOpen} columns={columns} />
                  ))}
                </ul>
              </div>
            ) : (
              <div className="@container">
                <ul className="grid gap-4 @[41rem]:grid-cols-2 @[62rem]:grid-cols-6">
                  {group.list.map((entry, i) => (
                    <FeedCard key={entry.feed.id} entry={entry} now={now} onOpen={onOpen} lone={list.length === 1} className={span(i, group.list.length)} />
                  ))}
                </ul>
              </div>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}
