"use client";

import { useState } from "react";
import { Headline } from "@/components/headline";
import { AppShell } from "@/components/site-nav";
import { Button, ButtonLink, Card, ConnectionStatus, EmptyState, Icon, Skeleton, type IconName } from "@/components/ui";
import { bestToUse, feedOutlook, summary, upcomingResets, whenWords } from "@/lib/insights";
import { HistorySection, type RangeDays } from "./history-section";
import { DailyBudgets, PaceList, ResetTimeline, UseNext } from "./outlook";
import { Subscriptions } from "./subscriptions";
import { useHistory, useSnapshot } from "./use-insights";

export function Insights() {
  const { snapshot, down } = useSnapshot();
  const [range, setRange] = useState<RangeDays>("7");
  const past = useHistory(Number(range));

  /** The server answers, but no feed has a reading to judge by: the dashboard says the same. */
  const seen = snapshot?.feeds.filter((f) => f.enabled && f.configured && !f.ghost).map((f) => feedOutlook(f, snapshot.now).binding) ?? [];
  const blind = seen.length > 0 && seen.every((b) => !b || b.state === "unknown");

  const status = (
    <ConnectionStatus state={down ? "down" : snapshot ? (blind ? "silent" : "live") : "connecting"} detail={down && snapshot ? "Showing the last readings" : undefined} />
  );
  if (!snapshot) {
    return (
      <AppShell active="insights" heading={<span className="sr-only">Insights</span>} status={status}>
        {down ? (
          <Card>
            <EmptyState icon="unlink" title="The server did not answer" action={<Button icon="refresh" onClick={() => window.location.reload()}>Try again</Button>}>
              Check that the usage monitor is running. This page keeps trying on its own.
            </EmptyState>
          </Card>
        ) : (
          <Loading />
        )}
      </AppShell>
    );
  }

  const { now, demo } = snapshot;
  const roster = snapshot.feeds.filter((f) => f.enabled && f.configured && !f.ghost);
  const wire = snapshot.device.th;
  const title = snapshot.device.hdr;
  if (roster.length === 0) {
    return (
      <AppShell active="insights" heading="Insights" title={title} wire={wire} status={status}>
        <Card>
          <EmptyState icon="gauge" title="Connect a feed first" action={<ButtonLink href="/config" icon="sliders" variant="primary">Open settings</ButtonLink>}>
            Insights are worked out from your readings. Once a feed is connected, this page tells you whether each limit will last and which plan to use next.
          </EmptyState>
        </Card>
      </AppShell>
    );
  }

  const headline = summary(snapshot.feeds, now);
  const list = bestToUse(snapshot.feeds, now);
  const resets = upcomingResets(snapshot.feeds, now);
  const next = resets[0];
  const recorded = past.history?.feeds.length ?? 0;

  return (
    <AppShell
      active="insights"
      title={title}
      wire={wire}
      status={status}
    >
      {demo && (
        <p className="flex items-start gap-2 rounded-md border border-warn/60 bg-soft-warn px-4 py-3 text-sm text-text">
          <Icon name="play" size={18} className="mt-px text-warn" />
          Demo mode is on. This page still shows your own readings, which are paused until you leave it on the dashboard.
        </p>
      )}
      <Headline summary={headline}>{next && <p>Next to reset: {next.label}, {next.name}, {whenWords(next.at, now)}.</p>}</Headline>
      <div className="grid items-start gap-5 lg:grid-cols-2">
        <UseNext list={list} feeds={snapshot.feeds} now={now} />
        <ResetTimeline resets={resets} now={now} />
      </div>
      {!demo && !down && <DailyBudgets feeds={roster} now={now} />}
      <PaceList feeds={roster} now={now} />
      {!demo && <Subscriptions />}

      {past.history && recorded > 0 ? (
        <HistorySection
          history={past.history}
          days={past.days}
          range={range}
          onRangeChange={setRange}
          loading={past.loading}
          error={past.error}
          onRetry={past.retry}
          feeds={snapshot.feeds}
          now={now}
        />
      ) : past.history ? (
        <NewInstall />
      ) : past.error ? (
        <Card>
          <EmptyState icon="warn" title="The history could not be loaded" action={<Button icon="refresh" onClick={past.retry}>Try again</Button>}>{past.error}</EmptyState>
        </Card>
      ) : (
        <Card aria-busy="true"><Skeleton className="h-64 w-full" /></Card>
      )}
    </AppShell>
  );
}

const COMING: { icon: IconName; when: string; what: string }[] = [
  { icon: "chart", when: "Within the hour", what: "A chart of each limit, with a reading every ten minutes." },
  { icon: "gauge", when: "After the first day", what: "Which hours of the week you use the most. Two weeks make it dependable." },
  { icon: "refresh", when: "After a full period", what: "How high you usually get, how often you hit the limit, and how much goes unused. For a weekly limit that takes until its second reset." },
];

function NewInstall() {
  return (
    <Card>
      <h2 className="font-heading text-lg font-semibold text-text">Your history starts now</h2>
      <p className="mt-0.5 text-sm text-dim">Nothing is recorded yet. Leave the server running and this fills in by itself.</p>
      <ol className="mt-5 grid gap-5 sm:grid-cols-3">
        {COMING.map(({ icon, when, what }) => (
          <li key={when} className="border-t-2 border-line pt-3">
            <p className="flex items-center gap-2 text-base font-medium text-text"><Icon name={icon} size={18} className="text-accent" />{when}</p>
            <p className="mt-1 text-sm text-pretty text-dim">{what}</p>
          </li>
        ))}
      </ol>
    </Card>
  );
}

function Loading() {
  return (
    <div aria-busy="true" aria-label="Loading insights" className="flex flex-col gap-5">
      <Skeleton className="h-10 w-2/3" />
      <div className="grid gap-5 lg:grid-cols-2">
        <Skeleton className="h-72 w-full" />
        <Skeleton className="h-72 w-full" />
      </div>
      <Skeleton className="h-64 w-full" />
    </div>
  );
}
