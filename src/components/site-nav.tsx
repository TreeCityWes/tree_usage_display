"use client";

import Link from "next/link";
import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { BrowserAlerts } from "@/components/alerts/browser-alerts";
import { DisplayThemeProvider } from "@/components/display-theme";
import { ButtonLink, IconButton } from "@/components/ui/button";
import { Icon, type IconName } from "@/components/ui/icon";
import { useToast } from "@/components/ui/toast";
import { cn } from "@/lib/utils";

export type NavTab = "dashboard" | "insights" | "settings" | "guide";

const TABS: readonly { key: NavTab; href: string; label: string; icon: IconName }[] = [
  { key: "dashboard", href: "/", label: "Dashboard", icon: "gauge" },
  { key: "insights", href: "/insights", label: "Insights", icon: "chart" },
  { key: "settings", href: "/config", label: "Settings", icon: "sliders" },
  { key: "guide", href: "/guide", label: "Guide", icon: "book" },
];

export type SiteNavProps = {
  /** The configured display title. Without it, the last one this browser saw. */
  title?: string;
  active?: NavTab;
  /** Compact slot beside the actions; made for <ConnectionStatus>. */
  status?: ReactNode;
};

const TITLE_KEY = "ui-title";
function rememberedTitle() {
  try {
    return localStorage.getItem(TITLE_KEY);
  } catch {
    return null;
  }
}
const never = () => () => undefined;

/**
 * Header with the main tabs, "Open display" and log out. On phones the tabs move
 * to a bar at the bottom of the screen, and globals.css pads the page for it.
 * It renders no h1: the page's own heading is that.
 */
export function SiteNav({ title, active, status }: SiteNavProps) {
  const { toast } = useToast();
  const [leaving, setLeaving] = useState(false);
  const remembered = useSyncExternalStore(never, rememberedTitle, () => null);
  useEffect(() => {
    if (!title) return;
    try {
      localStorage.setItem(TITLE_KEY, title);
    } catch {
      // Private mode: pages without a payload show the default name.
    }
  }, [title]);

  const logOut = async () => {
    setLeaving(true);
    try {
      const res = await fetch("/api/auth/logout", { method: "POST", headers: { "content-type": "application/json" } });
      if (!res.ok) throw new Error(`status ${res.status}`);
      window.location.reload();
    } catch {
      setLeaving(false);
      toast({ title: "Could not log out", detail: "The server did not answer. Check that it is running, then try again.", tone: "crit" });
    }
  };

  return (
    <>
      <BrowserAlerts />
      <header data-app-nav className="flex h-14 items-stretch font-sans gap-2 border-b border-line md:gap-6">
        <Link href="/" className="flex min-w-0 items-center gap-2.5 rounded-sm text-text">
          <Icon name="gauge" size={24} className="text-glow" />
          <span className="truncate font-heading text-base font-semibold tracking-wide">{title || remembered || "Usage monitor"}</span>
        </Link>

        <nav aria-label="Main" className="hidden items-stretch md:flex">
          {TABS.map((tab) => {
            const current = tab.key === active;
            return (
              <Link
                key={tab.key}
                href={tab.href}
                aria-current={current ? "page" : undefined}
                className={cn(
                  "relative flex items-center px-3 text-sm font-medium transition-colors focus-visible:-outline-offset-2",
                  current ? "text-text" : "text-dim hover:text-text",
                )}
              >
                {tab.label}
                {current && <span aria-hidden="true" className="absolute inset-x-3 -bottom-px h-0.5 bg-primary" />}
              </Link>
            );
          })}
        </nav>

        <div className="ml-auto flex shrink-0 items-center gap-1">
          {status && <div className="mr-1 flex items-center md:mr-3">{status}</div>}
          <ButtonLink href="/display" target="_blank" variant="quiet" icon="screen" className="hidden px-3 lg:inline-flex">
            Open display
          </ButtonLink>
          <ButtonLink href="/display" target="_blank" variant="quiet" icon="screen" aria-label="Open display" title="Open display" className="w-10 px-0 lg:hidden" />
          <IconButton icon="logout" label="Log out" busy={leaving} onClick={() => void logOut()} />
        </div>
      </header>

      <nav
        aria-label="Main"
        className="fixed inset-x-0 bottom-0 z-40 border-t font-sans border-line bg-panel pr-[env(safe-area-inset-right)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] md:hidden"
      >
        <ul className="flex h-(--tabbar-h)">
          {TABS.map((tab) => {
            const current = tab.key === active;
            return (
              <li key={tab.key} className="flex-1">
                <Link
                  href={tab.href}
                  aria-current={current ? "page" : undefined}
                  className={cn(
                    "relative flex h-full flex-col items-center justify-center gap-1 text-xs font-medium focus-visible:-outline-offset-2",
                    current ? "text-text" : "text-dim",
                  )}
                >
                  {current && <span aria-hidden="true" className="absolute top-0 h-0.5 w-10 bg-primary" />}
                  <Icon name={tab.icon} size={22} className={current ? "text-glow" : undefined} />
                  {tab.label}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
    </>
  );
}

export type AppShellProps = SiteNavProps & {
  /** The payload's `th`. Without it the page keeps the last palette this browser saw. */
  wire?: string;
  /** The page's h1. */
  heading?: ReactNode;
  /** One sentence under the heading. */
  intro?: ReactNode;
  /** Buttons beside the heading. */
  actions?: ReactNode;
  /** A wider column, for pages of cards that fill a large monitor. */
  wide?: boolean;
  children: ReactNode;
};

/** Everything around a signed-in page: palette, header, tabs, heading and the content column. */
export function AppShell({ title, active, status, wire, heading, intro, actions, wide, children }: AppShellProps) {
  return (
    <DisplayThemeProvider root wire={wire}>
      <a
        href="#main"
        className="sr-only z-50 rounded-sm bg-primary px-4 py-2.5 text-sm font-semibold text-on-primary focus-visible:not-sr-only focus-visible:fixed focus-visible:top-2 focus-visible:left-2"
      >
        Skip to content
      </a>
      <div className={cn("mx-auto flex w-full flex-1 flex-col px-4 sm:px-6", wide ? "max-w-[100rem]" : "max-w-6xl")}>
        <SiteNav title={title} active={active} status={status} />
        <main id="main" tabIndex={-1} className="flex flex-1 flex-col gap-6 py-6 outline-none">
          {(heading || actions) && (
            <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
              <div className="min-w-0">
                {heading && <h1 className="font-heading text-2xl leading-tight font-semibold text-balance text-text sm:text-3xl">{heading}</h1>}
                {intro && <p className="mt-1.5 max-w-prose text-base text-dim">{intro}</p>}
              </div>
              {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
            </div>
          )}
          {children}
        </main>
      </div>
    </DisplayThemeProvider>
  );
}
