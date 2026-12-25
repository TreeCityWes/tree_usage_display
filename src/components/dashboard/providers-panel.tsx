"use client";

import { Button, Card, Icon, providerIcon, StatusIcon } from "@/components/ui";
import { isProblem, needsAttention } from "@/lib/collectors/health";
import type { CollectorProviderStatus, CollectorStatus, FeedSource } from "@/lib/types";
import { ago } from "./glance";
import { PanelLink } from "./panel-link";
import { inUse, type Checks } from "./use-checks";
import { HEALTH_HREF } from "./use-panel";

function Provider({ provider: p, running, now }: { provider: CollectorProviderStatus; running: ReadonlySet<FeedSource>; now: number }) {
  const checking = running.has(p.id);
  const waiting = p.checkedAt === undefined;
  const state = waiting ? "stale" : p.code === "ok" ? "ok" : needsAttention(p, now) ? "warn" : "stale";
  const word = checking ? "checking" : waiting ? "waiting for its first check" : p.code === "ok" ? "working" : state === "warn" ? "needs attention" : "trying again";
  return (
    <li className="inline-flex h-7 max-w-full items-center gap-1.5 rounded-sm border border-line bg-well px-2 text-[0.8125rem] text-text">
      <Icon name={providerIcon(p.id)} size={16} className="shrink-0 text-dim" />
      <span className="truncate">{p.label}</span>
      {checking ? <Icon name="refresh" size={14} title={word} className="ui-spin shrink-0 text-accent" /> : <StatusIcon state={state} label={word} size={14} className="shrink-0" />}
    </li>
  );
}

/** Is everything reporting, when was it last asked, and asking again. */
export function ProvidersPanel({ collectors, checks, now, onOpen }: { collectors: CollectorStatus | undefined; checks: Checks; now: number; onOpen: (href: string) => void }) {
  const providers = inUse(collectors);
  if (!collectors || providers.length === 0) return null;
  const { running, error, checkAll } = checks;
  const asked = providers.filter((p) => p.checkedAt !== undefined);
  const bad = asked.filter((p) => isProblem(p.code)).length;
  const total = providers.length;
  const age = collectors.lastAt === null ? "not checked yet" : `checked ${ago(Math.max(0, now - collectors.lastAt))}`;
  const state = running.size > 0
    ? `Waiting for ${running.size === 1 ? "one answer" : `${running.size} answers`}`
    : bad > 0 ? `${total - bad} of ${total} reporting` : total === 1 ? "Reporting" : `All ${total} reporting`;
  return (
    <Card pad="none" className="p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="font-heading text-base leading-snug font-semibold text-text">Providers</h2>
          <p className="mt-0.5 text-[0.8125rem] text-balance text-dim">
            {/* The age ticks on its own, so it stays outside what is announced. */}
            <span role="status">{state}</span>
            {running.size === 0 && `, ${age}`}
          </p>
        </div>
        <Button size="sm" icon="refresh" busy={running.size > 0} onClick={checkAll}>{running.size > 0 ? "Checking" : total === 1 ? "Check now" : "Check all"}</Button>
      </div>
      {error && <p role="alert" className="mt-2 text-sm text-crit">{error}</p>}
      <ul className="mt-3 flex flex-wrap gap-1.5">
        {providers.map((p) => <Provider key={p.id} provider={p} running={running} now={now} />)}
      </ul>
      <PanelLink href={HEALTH_HREF} onOpen={onOpen} className="hit-40 mt-3 inline-flex items-center gap-1 rounded-sm text-sm text-dim hover:text-text">
        Provider details
        <Icon name="chevron-right" size={16} />
      </PanelLink>
    </Card>
  );
}
