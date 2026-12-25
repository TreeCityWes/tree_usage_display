"use client";

import { useEffect, useId, useRef, useState } from "react";
import { AppShell } from "@/components/site-nav";
import { Input } from "@/components/ui";
import { GLOSSARY, type GlossaryKey } from "@/lib/glossary";
import { cn } from "@/lib/utils";
import { Alerts } from "./alerts";
import { Antigravity } from "./antigravity";
import { Displays } from "./displays";
import { Limits } from "./limits";
import { Pace } from "./pace";
import { PROVIDER_ROWS } from "./providers";
import { ReadAFeed } from "./read-a-feed";
import { findInGuide, type GuideEntry } from "./search";
import { providerId, Sources } from "./sources";
import { SYMPTOMS, Trouble } from "./trouble";
import { wordId, Words } from "./words";

const SECTIONS = [
  { id: "read", label: "Read a feed", also: "percent used bar level verdict example slider colour color marks warning critical" },
  { id: "limits", label: "Limits", also: "5-hour five hour weekly monthly window several 5h w m bal reset" },
  { id: "pace", label: "Pace", also: "forecast full eta run out projection trust estimate" },
  { id: "words", label: "Words", also: "stale idle dimmed ghost tracked balance glossary meaning" },
  { id: "displays", label: "Displays", also: "set up setup screen connect" },
  { id: "sources", label: "Accuracy", also: "providers published unofficial api source key login credential numbers come from" },
  { id: "antigravity", label: "Antigravity", also: "another computer reporter agy gemini pc" },
  { id: "alerts", label: "Alerts", also: "notification message telegram discord slack ntfy webhook" },
  { id: "trouble", label: "Fix a problem", also: "troubleshooting help wrong broken" },
] as const;

const ENTRIES: GuideEntry[] = [
  ...SYMPTOMS.map(({ id, title, also }) => ({ id, title, also, kind: "Problem" })),
  ...SECTIONS.map(({ id, label, also }) => ({ id, title: label, also, kind: "Section" })),
  { id: "dashboard", title: "Dashboard", also: "another computer open address set up browser", kind: "Display" },
  { id: "phone", title: "Phone or tablet", also: "android termux wake lock screen set up", kind: "Display" },
  { id: "cyd", title: "Small desk display (CYD)", also: "cheap yellow display esp32 firmware flash wifi boot button set up light led", kind: "Display" },
  { id: "overlay", title: "Stream overlay", also: "obs twitch browser source recording set up", kind: "Display" },
  ...(Object.keys(GLOSSARY) as GlossaryKey[]).map((key) => ({ id: wordId(key), title: GLOSSARY[key].term, also: GLOSSARY[key].text, kind: "Word" })),
  ...PROVIDER_ROWS.map((p) => ({ id: providerId(p.source), title: p.name, also: `${p.shows} ${p.needs} ${p.access}`, kind: "Provider" })),
];

/** Shows an anchor: opens the closed parts around it, then scrolls to it. */
function reveal(id: string) {
  const target = id ? document.getElementById(id) : null;
  if (!target) return;
  for (let el: Element | null = target; el; el = el.parentElement) if (el instanceof HTMLDetailsElement) el.open = true;
  // A display's anchor is its card, and its steps are what the reader came for.
  if (target.hasAttribute("data-display")) target.querySelector("details")?.setAttribute("open", "");
  target.scrollIntoView();
  const focus = target instanceof HTMLDetailsElement ? target.querySelector("summary") : target;
  focus?.focus({ preventScroll: true });
}

/**
 * Follows the address: the page appears only after the session check, too late
 * for the browser's own jump, and it cannot open a closed part.
 */
function useAnchors() {
  useEffect(() => {
    const follow = () => reveal(decodeURIComponent(window.location.hash.slice(1)));
    follow();
    window.addEventListener("hashchange", follow);
    return () => window.removeEventListener("hashchange", follow);
  }, []);
}

/** The section being read: the last one whose top has passed the upper third of the window. */
function useCurrentSection() {
  const [current, setCurrent] = useState<string>(SECTIONS[0].id);
  useEffect(() => {
    let frame = 0;
    const measure = () => {
      frame = 0;
      const line = window.innerHeight / 3;
      const atEnd = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2;
      const passed = SECTIONS.filter(({ id }) => (document.getElementById(id)?.getBoundingClientRect().top ?? Infinity) <= line);
      setCurrent((atEnd ? SECTIONS[SECTIONS.length - 1] : (passed[passed.length - 1] ?? SECTIONS[0])).id);
    };
    const later = () => (frame ||= requestAnimationFrame(measure));
    later();
    window.addEventListener("scroll", later, { passive: true });
    window.addEventListener("resize", later);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", later);
      window.removeEventListener("resize", later);
    };
  }, []);
  return current;
}

function Contents() {
  const current = useCurrentSection();
  const strip = useRef<HTMLUListElement>(null);
  useEffect(() => {
    const list = strip.current;
    const link = list?.querySelector<HTMLElement>("[aria-current]");
    if (list && link) list.scrollLeft = link.offsetLeft - (list.clientWidth - link.offsetWidth) / 2;
  }, [current]);
  return (
    <nav aria-label="Guide sections" className="sticky top-0 z-10 -mx-4 bg-bg sm:-mx-6 lg:top-6 lg:mx-0 lg:max-h-[calc(100dvh-3rem)] lg:self-start lg:overflow-y-auto">
      <ul ref={strip} className="relative flex gap-1 overflow-x-auto border-b border-line px-4 [scrollbar-width:none] sm:px-6 lg:flex-col lg:gap-0 lg:overflow-visible lg:border-b-0 lg:border-l lg:px-0">
        {SECTIONS.map(({ id, label }) => {
          const on = id === current;
          return (
            <li key={id} className="shrink-0">
              <a
                href={`#${id}`}
                aria-current={on ? "location" : undefined}
                className={cn(
                  "flex min-h-11 items-center border-b-2 px-3 text-sm -outline-offset-2 lg:-ml-px lg:min-h-10 lg:border-b-0 lg:border-l-2 lg:px-4",
                  on ? "border-primary font-semibold text-text" : "border-transparent text-dim hover:text-text",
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

function Search() {
  const [query, setQuery] = useState("");
  const box = useRef<HTMLDivElement>(null);
  const listId = useId();
  const hits = findInGuide(ENTRIES, query);
  const asked = query.trim() !== "";
  const go = (id: string) => {
    setQuery("");
    // Already there: the address does not change, so nothing else would react.
    if (window.location.hash === `#${id}`) reveal(id);
    else window.location.hash = id;
  };
  return (
    <div
      ref={box}
      role="search"
      className="relative w-[calc(100vw-2rem)] sm:w-[22rem]"
      onKeyDown={(event) => event.key === "Escape" && setQuery("")}
      onBlur={(event) => !box.current?.contains(event.relatedTarget) && setQuery("")}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (hits[0]) go(hits[0].id);
        }}
      >
        <Input icon="search" label="Search the guide" hideLabel type="search" placeholder="Search, such as stale or LINK LOST" value={query} onValueChange={setQuery} autoComplete="off" aria-controls={asked ? listId : undefined} />
      </form>
      <p role="status" className="sr-only">{asked ? `${hits.length} ${hits.length === 1 ? "result" : "results"}` : ""}</p>
      {asked && (
        <ul id={listId} className="absolute inset-x-0 top-full z-20 mt-1 max-h-[min(26rem,60dvh)] overflow-y-auto rounded-md border border-edge bg-raised p-1 shadow-lg">
          {hits.length === 0 && <li className="px-3 py-2.5 text-sm text-dim">Nothing found. Try one word, such as a provider’s name.</li>}
          {hits.map(({ id, title, kind }) => (
            <li key={id}>
              <a
                href={`#${id}`}
                onClick={(event) => {
                  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                  event.preventDefault();
                  go(id);
                }}
                className="flex min-h-10 items-center justify-between gap-3 rounded-sm px-3 py-2 text-sm text-text -outline-offset-2 hover:bg-hover"
              >
                <span>{title}</span>
                <span className="shrink-0 text-xs text-dim">{kind}</span>
              </a>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Contained() {
  useAnchors();
  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-[10.5rem_minmax(0,1fr)] lg:gap-10">
      <Contents />
      <div className="flex min-w-0 flex-col gap-14">
        <ReadAFeed />
        <Limits />
        <Pace />
        <Words />
        <Displays />
        <Sources />
        <Antigravity />
        <Alerts />
        <Trouble />
      </div>
    </div>
  );
}

export function Guide() {
  return (
    <AppShell active="guide" heading="Guide" intro="What the numbers mean, how to set up each display, and what to do when something looks wrong." actions={<Search />}>
      <Contained />
    </AppShell>
  );
}
