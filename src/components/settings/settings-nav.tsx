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
    <div className="contents md:sticky md:top-4 md:flex md:max-h-[calc(100dvh-2rem)] md:flex-col md:self-start">
      {/* Outside the part that scrolls, so its results can reach over the page. */}
      <div className="md:relative md:z-30 md:mb-3">{search}</div>
      <nav aria-label="Settings sections" className="sticky top-0 z-20 -mx-4 min-w-0 bg-bg sm:-mx-6 md:static md:mx-0 md:min-h-0 md:overflow-y-auto">
        <ul
          ref={strip}
          className="relative flex gap-1 overflow-x-auto border-b border-line px-4 [scrollbar-width:none] sm:px-6 md:flex-col md:gap-0.5 md:overflow-visible md:border-b-0 md:px-0"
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
                    "relative flex h-11 items-center gap-2 px-3 text-sm focus-visible:-outline-offset-2 md:h-auto md:gap-3 md:rounded-md md:py-2",
                    on ? "text-text md:bg-panel" : "text-dim hover:text-text md:hover:bg-hover",
                  )}
                >
                  <Icon name={icon} className={cn("max-md:hidden", on && "text-glow")} />
                  <span className="min-w-0 md:flex-1">
                    <span className={cn("block font-semibold", !on && "md:text-text")}>{label}</span>
                    {summary && <span className="block truncate text-[0.8125rem] leading-snug text-dim max-md:hidden">{summary.text}</span>}
                  </span>
                  {summary?.attention && <StatusIcon state="warn" label={summary.text} size={16} />}
                  {on && <span aria-hidden="true" className="absolute inset-x-3 bottom-0 h-0.5 bg-primary md:inset-x-auto md:inset-y-2 md:left-0 md:h-auto md:w-0.5" />}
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
