"use client";

import { useEffect, useMemo, useState } from "react";
import { Answers } from "@/components/dashboard/answers";
import { DevicePreview } from "@/components/dashboard/device-preview";
import { FeedDetail } from "@/components/dashboard/feed-detail";
import { FeedsSection, SORTS } from "@/components/dashboard/feeds-section";
import { FirstRun } from "@/components/dashboard/first-run";
import { ageFeeds, ago, arrange, countdown, demoFeeds, entries, grouped, isListed, tabTitle } from "@/components/dashboard/glance";
import { HelpSheet } from "@/components/dashboard/help-sheet";
import { DemoNotice, DownNotice } from "@/components/dashboard/notices";
import { ProvidersPanel } from "@/components/dashboard/providers-panel";
import { useChecks } from "@/components/dashboard/use-checks";
import { useDeviceTwin } from "@/components/dashboard/use-device-twin";
import { useLiveSnapshot } from "@/components/dashboard/use-live-snapshot";
import { feedHref, HEALTH_HREF, usePanel } from "@/components/dashboard/use-panel";
import { useMedia, usePrefs } from "@/components/dashboard/use-prefs";
import { useShortcuts } from "@/components/dashboard/use-shortcuts";
import { PanelLink } from "@/components/dashboard/panel-link";
import { HealthList, HealthNotice } from "@/components/health";
import { LEVEL_STATUS } from "@/components/insights/outlook";
import { deviceScreenCount } from "@/components/lcd-screen";
import { AppShell } from "@/components/site-nav";
import { Button, Card, ConnectionStatus, Dialog, EmptyState, Skeleton, StatusIcon, Icon } from "@/components/ui";
import { needsAttention, problemsFirst } from "@/lib/collectors/health";
import { summary, upcomingResets, type OutlookLevel } from "@/lib/insights";

const LEVEL_WORD: Record<OutlookLevel, string> = { ok: "On track", warn: "Needs an eye", crit: "Needs attention", unknown: "Not known" };

/** Moves focus along the feeds, starting at the first. */
function stepFocus(by: 1 | -1) {
  const links = [...document.querySelectorAll<HTMLElement>("[data-feed-link]")];
  const at = links.indexOf(document.activeElement as HTMLElement);
  const next = at < 0 ? (by === 1 ? 0 : links.length - 1) : Math.min(links.length - 1, Math.max(0, at + by));
  links[next]?.focus();
}

export function Dashboard() {
  const live = useLiveSnapshot();
  const { snapshot, status, error, now, refresh } = live;
  const [prefs, setPrefs] = usePrefs();
  const panel = usePanel();
  const [help, setHelp] = useState(false);
  const beside = useMedia("(min-width: 64rem)");
  const checks = useChecks(snapshot?.collectors, live.setCollectors, refresh);

  const device = snapshot?.device ?? null;
  const demo = snapshot?.demo ?? false;
  const screens = deviceScreenCount(device);
  const twin = useDeviceTwin(screens);
  const down = status === "error";

  const feeds = useMemo(() => {
    if (!snapshot) return [];
    if (snapshot.demo) return demoFeeds(snapshot.device, snapshot.feeds, snapshot.now);
    // The bench mirrors the device roster: no cards for collectors without credentials.
    const listed = snapshot.feeds.filter(isListed);
    return down ? ageFeeds(listed, now) : listed;
  }, [snapshot, down, now]);
  const list = useMemo(() => entries(feeds, now), [feeds, now]);
  /** In the order on screen, for stepping through the details. */
  const shown = grouped(arrange(list, prefs.sort, now), prefs.group).flatMap((g) => g.list);
  const previewOpen = prefs.preview ?? beside;

  const title = snapshot ? tabTitle(list, now, down ? "down" : demo ? "demo" : "live") : null;
  useEffect(() => {
    if (title === null) return;
    const before = document.title;
    document.title = title;
    return () => {
      // Another page may have named itself by now.
      if (document.title === title) document.title = before;
    };
  }, [title]);

  const step = (by: 1 | -1) => {
    const at = shown.findIndex((e) => e.feed.id === panel.feedId);
    if (at >= 0) panel.open(feedHref(shown[(at + by + shown.length) % shown.length].feed.id));
  };
  const move = (by: 1 | -1) => (panel.feedId !== null ? step(by) : stepFocus(by));
  useShortcuts(
    {
      r: checks.checkAll,
      j: () => move(1),
      k: () => move(-1),
      1: () => setPrefs({ sort: SORTS[0].value }),
      2: () => setPrefs({ sort: SORTS[1].value }),
      3: () => setPrefs({ sort: SORTS[2].value }),
      d: () => setPrefs({ density: prefs.density === "compact" ? "comfortable" : "compact" }),
      p: () => setPrefs({ preview: !previewOpen }),
      n: twin.next,
      o: () => window.open("/display", "_blank", "noopener"),
      "?": () => setHelp(true),
    },
    { enabled: prefs.keys && snapshot !== null, inDialog: panel.feedId !== null ? ["j", "k"] : [] },
  );

  const lastAt = snapshot?.collectors?.lastAt;
  const link = (
    <ConnectionStatus
      state={down ? "down" : status === "live" ? "live" : "connecting"}
      detail={down && snapshot ? "Showing the last readings" : demo ? "Demo" : lastAt ? `Checked ${ago(Math.max(0, now - lastAt))}` : undefined}
    />
  );
  const shell = { active: "dashboard" as const, title: device?.hdr, wire: device?.th, status: link, wide: true };

  if (!snapshot) {
    return (
      <AppShell {...shell} heading={<span className="sr-only">Dashboard</span>}>
        {error ? (
          <Card>
            <EmptyState icon="unlink" title="The server did not answer" action={<Button icon="refresh" onClick={() => void refresh()}>Try again</Button>}>
              {error} Check that the usage monitor is running. This page keeps trying by itself.
            </EmptyState>
          </Card>
        ) : (
          <Loading />
        )}
      </AppShell>
    );
  }

  const downNotice = down && error && <DownNotice error={error} readAt={snapshot.now} now={now} everyMs={snapshot.pollIntervalMs} onRetry={refresh} />;
  if (list.length === 0) {
    return (
      <AppShell {...shell}>
        {downNotice}
        <FirstRun collectors={snapshot.collectors} refresh={refresh} />
      </AppShell>
    );
  }

  const headline = summary(feeds, now);
  const resets = upcomingResets(feeds, now);
  const [next] = resets;
  const { running } = checks;
  const checking = running.size === 1 ? [...running][0] : running.size > 1 ? "all" : null;
  const broken = demo ? [] : problemsFirst(snapshot.collectors?.providers ?? []).filter((p) => needsAttention(p, now));
  const providers = !demo && <ProvidersPanel collectors={snapshot.collectors} checks={checks} now={now} onOpen={panel.open} />;
  const preview = (
    <DevicePreview
      payload={device}
      status={status}
      sweepKey={live.sweepKey}
      pollPulse={live.pollPulse}
      twin={twin}
      screens={screens}
      open={previewOpen}
      onToggle={() => setPrefs({ preview: !previewOpen })}
    />
  );

  return (
    <AppShell {...shell}>
      {downNotice}
      {demo && <DemoNotice refresh={refresh} />}

      <div className="flex max-w-5xl items-start gap-3 sm:gap-4">
        <StatusIcon state={LEVEL_STATUS[headline.level]} label={LEVEL_WORD[headline.level]} size={38} className="mt-0.5 size-8 shrink-0 sm:size-[2.4rem]" />
        <div className="min-w-0">
          <h1 className="font-heading text-[1.65rem] leading-[1.18] font-semibold text-balance text-text sm:text-4xl sm:leading-[1.15] [@media(max-height:30rem)]:text-2xl">{headline.sentence}</h1>
          <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-base text-dim">
            {next && <p>Next to reset: {next.label}, {next.name}, in {countdown(next.at - now)}.</p>}
            {/* Beside the feeds the notice itself is in view. */}
            {!beside && broken.length > 0 && (
              <PanelLink href={HEALTH_HREF} onOpen={panel.open} className="hit-40 inline-flex items-center gap-1.5 rounded-sm text-text underline decoration-edge underline-offset-4">
                <Icon name="warn" size={18} className="text-warn" />
                {broken.length === 1 ? `${broken[0].label} needs fixing` : `${broken.length} providers need fixing`}
              </PanelLink>
            )}
          </div>
        </div>
      </div>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_21rem] lg:grid-rows-[auto_1fr] lg:gap-x-6">
        <Answers list={list} resets={resets} now={now} onOpen={panel.open} className="self-start" />
        {(beside || broken.length > 0) && (
          <div className="flex min-w-0 flex-col gap-4 lg:col-start-2 lg:row-span-2 lg:row-start-1">
            {!demo && <HealthNotice collectors={snapshot.collectors} now={now} onCheck={checks.checkOne} checking={checking} moreHref={HEALTH_HREF} />}
            {beside && providers}
            {beside && preview}
          </div>
        )}
        <FeedsSection list={list} now={now} demo={demo} prefs={prefs} onPrefs={setPrefs} onOpen={panel.open} />
        {!beside && providers}
        {!beside && preview}
      </div>

      <Button variant="quiet" size="sm" className="hidden self-start md:inline-flex" onClick={() => setHelp(true)}>
        Keyboard shortcuts <kbd className="t-num rounded-[4px] border border-edge px-1.5">?</kbd>
      </Button>

      <FeedDetail feedId={panel.feedId} list={shown} collectors={snapshot.collectors} checks={checks} now={now} demo={demo} onStep={step} onClose={panel.close} />
      <Dialog open={panel.health && panel.feedId === null} onClose={panel.close} title="Providers" description="Where your numbers come from, problems first." size="lg">
        <HealthList collectors={snapshot.collectors} now={now} onCheck={checks.checkOne} checking={checking} error={checks.error} />
      </Dialog>
      <HelpSheet open={help} onClose={() => setHelp(false)} enabled={prefs.keys} onEnabled={(keys) => setPrefs({ keys })} />
    </AppShell>
  );
}

function Loading() {
  return (
    <div aria-busy="true" aria-label="Loading the dashboard" className="flex flex-col gap-6">
      <Skeleton className="h-10 w-2/3" />
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_21rem]">
        <Skeleton className="h-28 w-full" />
        <Skeleton className="h-28 w-full" />
        <Skeleton className="h-80 w-full" />
      </div>
    </div>
  );
}
