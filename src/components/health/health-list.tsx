"use client";

import { Button, ButtonLink, Disclosure, EmptyState, Icon, IconButton, providerIcon, Skeleton, StatusPill } from "@/components/ui";
import { isProblem, lasted, needsAttention, problemsFirst } from "@/lib/collectors/health";
import { FEEDS_HREF } from "@/lib/feed-link";
import type { CollectorProviderStatus, CollectorStatus, FeedSource } from "@/lib/types";
import { cn } from "@/lib/utils";
import { FixSteps } from "./fix-steps";
import { groupProblems, sinceText, when, type ProblemGroup } from "./words";

export type HealthListProps = {
  collectors: CollectorStatus | null | undefined;
  /** The server's clock, epoch ms. */
  now: number;
  /** Shows a check button on every row. Usually `check` from useProviderCheck. */
  onCheck?: (source: FeedSource) => void;
  checking?: FeedSource | "all" | null;
  /** `error` from useProviderCheck. */
  error?: string | null;
  className?: string;
};

function ago(at: number, now: number) {
  return now - at < 60_000 ? "Checked just now" : `Checked ${lasted(now - at)} ago`;
}

function Name({ children, id }: { children: string; id: FeedSource }) {
  return (
    <h3 className="flex min-w-0 items-center gap-2.5 text-base font-semibold text-text">
      <Icon name={providerIcon(id)} className="text-dim" />
      <span className="min-w-0 [overflow-wrap:anywhere]">{children}</span>
    </h3>
  );
}

function ProblemRow({ group: { lead, others }, now, onCheck, busy }: { group: ProblemGroup; now: number; onCheck?: HealthListProps["onCheck"]; busy: boolean }) {
  const yours = needsAttention(lead, now);
  return (
    <li className="px-4 py-4 sm:px-5">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <Name id={lead.id}>{[lead, ...others].map((p) => p.label).join(" and ")}</Name>
        {yours ? <StatusPill state="warn">Needs attention</StatusPill> : <StatusPill state="stale">Trying again</StatusPill>}
      </div>
      <p className="mt-2 text-sm font-medium text-text">{lead.title}.</p>
      <p className="mt-0.5 text-sm text-pretty text-dim">{sinceText(lead, now)}</p>
      <FixSteps steps={lead.fix} feed={lead.id} className="mt-3" />
      <div className="mt-3 flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <details className="group min-w-0 flex-1 basis-60 text-sm">
          <summary className="-ml-1 inline-flex min-h-10 cursor-pointer list-none items-center gap-1.5 rounded-sm px-1 text-dim hover:text-text">
            <Icon name="chevron-right" size={16} className="transition-transform group-open:rotate-90" />
            Technical details
          </summary>
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 pb-1 pl-5.5 text-[0.8125rem]">
            <dt className="text-dim">Answer</dt>
            <dd className="[overflow-wrap:anywhere] text-text">{lead.detail || "None"}</dd>
            <dt className="text-dim">Kind</dt>
            <dd className="text-text">{lead.code}</dd>
            {lead.since !== undefined && (
              <>
                <dt className="text-dim">Since</dt>
                <dd className="text-text">{when(lead.since, now)}</dd>
              </>
            )}
            {lead.nextTryAt !== undefined && (
              <>
                <dt className="text-dim">Next try</dt>
                <dd className="text-text">{lead.nextTryAt <= now ? "Now" : `In ${lasted(lead.nextTryAt - now)}`}, or as soon as its key or login changes</dd>
              </>
            )}
          </dl>
        </details>
        <div className="ml-auto flex items-center gap-3">
          {lead.checkedAt !== undefined && <span className="text-[0.8125rem] text-dim">{ago(lead.checkedAt, now)}</span>}
          {onCheck && (
            <Button size="sm" icon="refresh" busy={busy} onClick={() => onCheck(lead.id)}>
              {busy ? "Checking" : "Check now"}
            </Button>
          )}
        </div>
      </div>
    </li>
  );
}

function WorkingRow({ provider: p, now, onCheck, busy }: { provider: CollectorProviderStatus; now: number; onCheck?: HealthListProps["onCheck"]; busy: boolean }) {
  const waiting = p.checkedAt === undefined;
  return (
    <li className="flex items-center gap-3 py-2 pr-2 pl-4 sm:pl-5">
      <div className="grid min-w-0 flex-1 gap-x-4 gap-y-0.5 py-1 *:not-first:ml-7.5 md:grid-cols-[13rem_minmax(0,1fr)_auto] md:items-center md:*:not-first:ml-0">
        <Name id={p.id}>{p.label}</Name>
        <p className="min-w-0 text-sm text-dim [overflow-wrap:anywhere]">{waiting ? "Waiting for its first check" : p.detail}</p>
        {!waiting && <span className="text-[0.8125rem] text-dim">{ago(p.checkedAt!, now)}</span>}
      </div>
      <StatusPill state={waiting ? "stale" : "ok"}>{waiting ? "Waiting" : "Working"}</StatusPill>
      {onCheck && <IconButton icon="refresh" label={`Check ${p.label} now`} busy={busy} onClick={() => onCheck(p.id)} />}
    </li>
  );
}

/** Every provider in use, problems first. The rest is one line that opens. */
export function HealthList({ collectors, now, onCheck, checking, error, className }: HealthListProps) {
  if (!collectors) {
    return (
      <div aria-busy="true" className={cn("flex flex-col gap-4 rounded-md border border-line bg-panel p-5", className)}>
        <Skeleton className="w-2/3" />
        <Skeleton className="w-1/2" />
        <Skeleton className="w-3/5" />
      </div>
    );
  }
  const { providers } = collectors;
  // Nothing has been checked, and every provider says why: demo mode.
  if (providers.length > 0 && providers.every((p) => p.code === "paused")) {
    const [{ title, fix }] = providers;
    return (
      <div className={cn("rounded-md border border-line bg-panel", className)}>
        <EmptyState
          icon="pause"
          title={title}
          action={fix[0]?.href && <ButtonLink href={fix[0].href}>{fix[0].linkLabel}</ButtonLink>}
        >
          The numbers on the screens are made up, and no provider is contacted.
        </EmptyState>
      </div>
    );
  }

  const problems = groupProblems(problemsFirst(providers));
  const working = providers.filter((p) => p.code === "ok" || (p.checkedAt === undefined && isProblem(p.code)));
  const off = providers.filter((p) => p.code === "off");
  const unused = providers.filter((p) => p.code === "not-configured");
  const busy = (id: FeedSource) => checking === id || checking === "all";
  const rest = [
    ...(off.length ? [`${off.length} switched off`] : []),
    ...(unused.length ? [`${unused.length} not set up`] : []),
  ].join(", ");

  return (
    <div className={cn("flex min-w-0 flex-col gap-3", className)}>
      {error && (
        <p role="alert" className="flex items-start gap-2 text-sm text-crit">
          <Icon name="crit" size={18} className="mt-px" />
          {error}
        </p>
      )}
      {problems.length + working.length > 0 ? (
        <ul className="divide-y divide-line rounded-md border border-line bg-panel">
          {problems.map((group) => (
            <ProblemRow key={group.lead.id} group={group} now={now} onCheck={onCheck} busy={busy(group.lead.id)} />
          ))}
          {working.map((p) => (
            <WorkingRow key={p.id} provider={p} now={now} onCheck={onCheck} busy={busy(p.id)} />
          ))}
        </ul>
      ) : (
        <div className="rounded-md border border-line bg-panel">
          <EmptyState icon="link" title="No provider is connected yet" action={<ButtonLink href={FEEDS_HREF} variant="primary">Connect a provider</ButtonLink>}>
            Add a key, or switch on a login this computer already has.
          </EmptyState>
        </div>
      )}
      {rest && (
        <Disclosure title={rest}>
          <div className="flex flex-col gap-3 text-text">
            {off.length > 0 && <p>Switched off: {off.map((p) => p.label).join(", ")}.</p>}
            {unused.length > 0 && <p>Not set up: {unused.map((p) => p.label).join(", ")}.</p>}
            <ButtonLink href={FEEDS_HREF} size="sm" className="self-start" iconEnd="chevron-right">
              Open feed settings
            </ButtonLink>
          </div>
        </Disclosure>
      )}
    </div>
  );
}
