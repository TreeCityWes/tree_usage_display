"use client";

import { useEffect, useRef } from "react";
import { cn } from "@/lib/utils";

export type SettingsNavItem<Key extends string> = { key: Key; label: string };

/** Section links with real `#hash` URLs: a sticky list beside the page on desktop, a sliding strip on phones. */
export function SettingsNav<Key extends string>({
  items,
  active,
  onPick,
}: {
  items: readonly SettingsNavItem<Key>[];
  active: Key;
  /** Fires before the browser follows the link; not for clicks that open a new tab. */
  onPick: (key: Key) => void;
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
    <nav
      aria-label="Settings sections"
      className="sticky top-0 z-10 -mx-4 min-w-0 bg-bg md:top-6 md:mx-0 md:self-start"
    >
      <ul
        ref={strip}
        className="relative flex gap-1 overflow-x-auto border-b border-line px-4 [scrollbar-width:none] md:flex-col md:overflow-visible md:border-b-0 md:px-0"
      >
        {items.map(({ key, label }) => {
          const on = key === active;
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
                  "flex h-11 items-center border-b-2 px-3 text-sm font-medium transition-colors focus-visible:-outline-offset-2 md:h-10 md:rounded-r-sm md:border-b-0 md:border-l-2",
                  on ? "border-primary bg-panel text-text" : "border-transparent text-dim hover:bg-hover hover:text-text",
                )}
              >
                {label}
              </a>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
