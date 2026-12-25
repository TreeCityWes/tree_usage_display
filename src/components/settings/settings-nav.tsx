"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { Icon, StatusIcon, type IconName } from "@/components/ui";
import { cn } from "@/lib/utils";
import type { Summary } from "./section-summary";

export type SettingsNavItem<Key extends string> = { key: Key; label: string; icon: IconName };

/**
 * Section links with real `#hash` URLs and a line on how each one stands: a
 * sticky list beside the page on desktop, a sliding strip on phones.
 */
export function SettingsNav<Key extends string>({
  items,
  active,
  summaries,
  onPick,
  search,
  status,
}: {
  items: readonly SettingsNavItem<Key>[];
  active: Key;
  summaries: Partial<Record<Key, Summary>>;
  /** Fires before the browser follows the link; not for clicks that open a new tab. */
  onPick: (key: Key) => void;
  search: ReactNode;
  /** Saving, saved or refused. Hangs under the strip on phones. */
  status: ReactNode;
}) {
  const strip = useRef<HTMLUListElement>(null);
  const current = useRef<HTMLAnchorElement>(null);

  /** On phones the strip is wider than the screen: slide the current section into view. */
  useEffect(() => {
    const list = strip.current;
    const link = current.current;
    if (!list || !link) return;
    list.scrollLeft = link.offsetLeft - (list.clientWidth - link.offsetWidth) / 2;
  }, [active]);

  return (
    <div className="contents lg:sticky lg:top-4 lg:flex lg:max-h-[calc(100dvh-2rem)] lg:flex-col lg:self-start">
      {/* Outside the part that scrolls, so its results can reach over the page. */}
      <div className="lg:relative lg:z-30 lg:mb-3">{search}</div>
      <nav aria-label="Settings sections" className="sticky top-0 z-20 -mx-4 min-w-0 bg-bg sm:-mx-6 lg:static lg:mx-0 lg:min-h-0 lg:overflow-y-auto">
        <ul
          ref={strip}
          className="relative flex gap-1 overflow-x-auto border-b border-line px-4 [scrollbar-width:none] sm:px-6 lg:flex-col lg:gap-0.5 lg:overflow-visible lg:border-b-0 lg:px-0"
        >
          {items.map(({ key, label, icon }) => {
            const on = key === active;
            const summary = summaries[key];
            return (
              <li key={key} className="shrink-0">
                <a
                  ref={on ? current : undefined}
                  href={`#${key}`}
                  aria-current={on ? "page" : undefined}
                  onClick={(event) => {
                    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                    onPick(key);
                  }}
                  className={cn(
                    "relative flex h-11 items-center gap-2 px-3 text-sm focus-visible:-outline-offset-2 lg:h-auto lg:gap-3 lg:rounded-md lg:py-2",
                    on ? "text-text lg:bg-panel" : "text-dim hover:text-text lg:hover:bg-hover",
                  )}
                >
                  <Icon name={icon} className={cn("max-lg:hidden", on && "text-glow")} />
                  <span className="min-w-0 lg:flex-1">
                    <span className={cn("block font-semibold", !on && "lg:text-text")}>{label}</span>
                    {summary && <span className="block truncate text-[0.8125rem] leading-snug text-dim max-lg:hidden">{summary.text}</span>}
                  </span>
                  {summary?.attention && <StatusIcon state="warn" label={summary.text} size={16} />}
                  {on && <span aria-hidden="true" className="absolute inset-x-3 bottom-0 h-0.5 bg-primary lg:inset-x-auto lg:inset-y-2 lg:left-0 lg:h-auto lg:w-0.5" />}
                </a>
              </li>
            );
          })}
        </ul>
        {status}
      </nav>
    </div>
  );
}
