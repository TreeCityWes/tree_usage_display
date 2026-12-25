"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Icon } from "@/components/ui";
import { searchSettings, type SearchEntry } from "@/lib/settings-search";
import { cn } from "@/lib/utils";

/** Marks each section's panel with its key and label, for the search to read. */
export const SECTION_ATTRIBUTE = "data-settings-section";

type Found = SearchEntry & { element: HTMLElement };

const SOURCES = "h2,h3,[role=heading],label,legend,[role=radiogroup],[role=slider],[data-search]";
const words = (el: Element | null | undefined) => (el?.textContent ?? "").replace(/\s+/g, " ").trim();
const byId = (ids: string | null) => (ids ? ids.split(/\s+/).map((id) => words(document.getElementById(id))).join(" ") : "");

/** Reads the controls that are on the page right now, in every section, so nothing has to be listed by hand. */
function readControls(): Found[] {
  const found: Found[] = [];
  const seen = new Set<string>();
  for (const panel of document.querySelectorAll<HTMLElement>(`[${SECTION_ATTRIBUTE}]`)) {
    const section = panel.getAttribute(SECTION_ATTRIBUTE) ?? "";
    const sectionLabel = panel.getAttribute("aria-label") ?? section;
    const add = (element: HTMLElement, label: string, context: string, extra: string) => {
      const id = `${section}|${context}|${label}`;
      if (!label || label.length > 60 || seen.has(id)) return;
      seen.add(id);
      found.push({ section, sectionLabel, label, context: context && context !== label ? context : undefined, words: extra, element });
    };
    add(panel, sectionLabel, "", panel.getAttribute("data-search-words") ?? "");
    for (const el of panel.querySelectorAll<HTMLElement>(SOURCES)) {
      if (el.closest("dialog, [data-search-skip], [aria-hidden=true]")) continue;
      // Radio cards are labels too, but the group they belong to is what people look for.
      if (el.tagName === "LABEL" && el.querySelector("input[type=radio]")) continue;
      const card = el.closest("section, details, article, li");
      const heading = words(card?.querySelector("h2,h3,[role=heading]"));
      const group = el.getAttribute("role") === "radiogroup" || el.getAttribute("role") === "slider";
      const label = el.getAttribute("data-search") || (group ? el.getAttribute("aria-label") || byId(el.getAttribute("aria-labelledby")) : words(el));
      const control = el.tagName === "LABEL" ? document.getElementById(el.getAttribute("for") ?? "") : null;
      const options = control instanceof HTMLSelectElement ? words(control) : group ? words(el) : "";
      const hint = byId((control ?? el).getAttribute("aria-describedby"));
      const intro = /^H\d$/.test(el.tagName) ? words(el.nextElementSibling).slice(0, 300) : "";
      add(control && !el.closest("[role=radiogroup]") ? control : el, label, heading, `${options.slice(0, 2000)} ${hint} ${intro}`);
    }
  }
  return found;
}

/** Scrolls to the control, opens what hides it, focuses it and marks it for a moment. */
function reveal(element: HTMLElement) {
  for (let el = element.closest("details"); el; el = el.parentElement?.closest("details") ?? null) el.open = true;
  const inside = element.matches("[role=radiogroup]") ? element.querySelector<HTMLElement>("input:checked,[tabindex='0']") : null;
  const target = inside ?? element;
  if (target.tabIndex < 0) target.tabIndex = -1;
  target.focus({ preventScroll: true });
  const box = element.closest<HTMLElement>("[role=radiogroup]") ?? element;
  box.scrollIntoView({ block: "center" });
  box.animate(
    [
      { outline: "2px solid var(--ui-primary)", outlineOffset: "6px" },
      { outline: "2px solid var(--ui-primary)", outlineOffset: "6px", offset: 0.75 },
      { outline: "2px solid transparent", outlineOffset: "6px" },
    ],
    1800,
  );
}

/** Type a few letters, get the matching controls from every section, and go straight to one. "/" jumps here. */
export function SettingsSearch<Key extends string>({ onGo }: { onGo: (section: Key) => void }) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const entries = useRef<Found[]>([]);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Found[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const typing = event.target instanceof HTMLElement && event.target.closest("input,textarea,select,[contenteditable]");
      if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey || typing || document.querySelector("dialog[open]")) return;
      event.preventDefault();
      input.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const look = (text: string) => {
    setQuery(text);
    setActive(0);
    setOpen(true);
    entries.current = readControls();
    setResults(searchSettings(entries.current, text));
  };
  const go = (found: Found | undefined) => {
    if (!found) return;
    setOpen(false);
    setQuery("");
    onGo(found.section as Key);
    // The section is hidden until React has drawn it.
    const wait = (tries: number) =>
      requestAnimationFrame(() => {
        if (found.element.getClientRects().length > 0) {
          if (found.element.hasAttribute(SECTION_ATTRIBUTE)) window.scrollTo(0, 0);
          else reveal(found.element);
        } else if (tries > 0) wait(tries - 1);
      });
    if (window.location.hash.slice(1) === found.section) {
      wait(0);
      return;
    }
    // The page drops the focus when the hash changes, so take it after that.
    window.addEventListener("hashchange", () => window.setTimeout(() => wait(30), 0), { once: true });
    window.location.hash = found.section;
  };

  const shown = open && query.trim() !== "";
  return (
    <div
      role="search"
      className="relative"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
    >
      <Icon name="search" size={18} className="pointer-events-none absolute top-[11px] left-3 text-dim" />
      <input
        ref={input}
        type="search"
        role="combobox"
        aria-label="Search settings"
        aria-expanded={shown}
        aria-controls={`${id}-list`}
        aria-autocomplete="list"
        aria-activedescendant={shown && results[active] ? `${id}-${active}` : undefined}
        placeholder="Search settings"
        autoComplete="off"
        spellCheck={false}
        value={query}
        onChange={(event) => look(event.target.value)}
        onFocus={() => query && look(query)}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            setOpen(false);
            setQuery("");
          } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            const n = results.length;
            if (n) setActive((i) => (i + (event.key === "ArrowDown" ? 1 : n - 1)) % n);
          } else if (event.key === "Enter") {
            event.preventDefault();
            go(results[active]);
          }
        }}
        className="h-10 w-full rounded-sm border border-edge bg-well pr-3 pl-10 text-base text-text placeholder:text-dim focus-visible:border-focus focus-visible:outline-2 focus-visible:outline-offset-0 sm:text-sm [&::-webkit-search-cancel-button]:hidden"
      />
      {shown && (
        <div className="absolute inset-x-0 top-full z-30 mt-1.5 rounded-md border border-edge bg-raised p-1 shadow-float md:right-auto md:w-80">
          <ul id={`${id}-list`} role="listbox" aria-label="Matching settings">
            {results.map((found, i) => (
              <li
                key={`${found.section}|${found.context}|${found.label}`}
                id={`${id}-${i}`}
                role="option"
                aria-selected={i === active}
                // Keep the focus in the field, so its blur does not close the list first.
                onPointerDown={(event) => event.preventDefault()}
                onClick={() => go(found)}
                onPointerMove={() => i !== active && setActive(i)}
                className={cn("flex min-h-11 cursor-pointer flex-col justify-center rounded-sm px-3 py-1.5", i === active && "bg-press")}
              >
                <span className="text-sm font-medium text-text">{found.label}</span>
                <span className="text-xs text-dim">{[found.label === found.sectionLabel ? "Section" : found.sectionLabel, found.context].filter(Boolean).join(", ")}</span>
              </li>
            ))}
          </ul>
          {results.length === 0 && <p className="px-3 py-2.5 text-sm text-dim">No setting matches “{query.trim()}”. Try one word, such as “clock”.</p>}
          <p role="status" className="sr-only">
            {results.length === 1 ? "1 match" : `${results.length} matches`}
          </p>
        </div>
      )}
    </div>
  );
}
