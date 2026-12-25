"use client";

import { useState } from "react";
import { FixSteps } from "@/components/health";
import { Badge, Button, Dialog, Disclosure, Icon, StatusIcon } from "@/components/ui";
import { isProblem } from "@/lib/collectors/health";
import { FEEDS_HREF } from "@/lib/feed-link";
import type { CollectorProviderStatus, FeedSource, FixStep } from "@/lib/types";
import { PROVIDER_NOTES, type ProviderGuide } from "../providers";
import { SecretFieldCard } from "../secret-field";
import type { ConfigFeed } from "../types";
import { useConfig } from "../use-config";
import { useFeeds } from "./context";

/** Links to this very section go nowhere from here. */
export const stepsHere = (steps: readonly FixStep[]): FixStep[] =>
  steps.map((step) => (step.href === FEEDS_HREF ? { text: step.text, ...(step.command ? { command: step.command } : {}) } : step));

/** How far to trust a provider's numbers, in plain words. */
export function TrustNotes({ guide }: { guide: ProviderGuide }) {
  const notes = [
    guide.unofficial && { key: "u", icon: "warn" as const, title: "Not an official API.", text: `${guide.unofficial} It can stop working without notice.` },
    guide.untested && { key: "t", icon: "info" as const, title: "Not tested yet.", text: "It follows the vendor's documentation, but has not been run against a real account. If something looks off, compare it with the vendor's own page." },
    guide.needs && { key: "n", icon: "info" as const, title: "Good to know.", text: guide.needs },
  ].filter((note) => !!note);
  if (notes.length === 0) return null;
  return (
    <ul className="flex flex-col gap-2 text-[0.8125rem] text-dim">
      {notes.map((note) => (
        <li key={note.key} className="flex gap-2">
          <Icon name={note.icon} size={16} className="mt-0.5" />
          <p className="max-w-prose">
            <span className="font-semibold text-text">{note.title}</span> {note.text}
          </p>
        </li>
      ))}
    </ul>
  );
}

/** What a check found: working, or what is wrong and how to fix it. */
export function CheckResult({ health }: { health: CollectorProviderStatus }) {
  if (health.code === "ok") {
    return (
      <div className="flex items-start gap-2 text-sm">
        <StatusIcon state="ok" size={20} />
        <div className="min-w-0">
          <p className="font-medium text-text">{health.title}.</p>
          {health.detail && <p className="text-[0.8125rem] [overflow-wrap:anywhere] text-dim">{health.detail}</p>}
        </div>
      </div>
    );
  }
  return (
    <div className="rounded-sm border border-warn/50 bg-soft-warn p-3">
      <p className="flex items-start gap-2 text-sm font-medium text-text">
        <Icon name="warn" className="text-warn" />
        {health.title}.
      </p>
      <FixSteps steps={stepsHere(health.fix)} className="mt-3" />
      {health.detail && <p className="mt-3 text-[0.8125rem] [overflow-wrap:anywhere] text-dim">It answered: {health.detail}</p>}
    </div>
  );
}

/** A provider feed's login or key: what is there, whether it works, and taking it away. */
export function Connection({ feed, guide, configured }: { feed: ConfigFeed; guide: ProviderGuide; configured: boolean }) {
  const { busy, config, feeds, providerStatus, saveSecret, reload } = useConfig();
  const { check, checking, checkError, refresh, readings, showAntigravity } = useFeeds();
  const [asking, setAsking] = useState(false);
  const source = feed.source as FeedSource;
  const health = providerStatus(source);
  const secrets = config?.secrets ?? {};
  const keys = guide.flag ? [guide.flag] : guide.fields.map((field) => field.key);
  const removable = keys.filter((key) => secrets[key]?.source === "file");
  const shares = feeds.filter((other) => other.id !== feed.id && (guide.sources as string[]).includes(other.source));
  const names = [feed, ...shares].map((other) => other.label).join(" and ");
  const from = readings?.feeds.get(feed.id)?.from;
  const testing = checking === source || checking === "all";

  const test = async () => {
    await check(source);
    await refresh();
  };
  const disconnect = async () => {
    for (const key of removable) if (!(await saveSecret(key, ""))) return;
    setAsking(false);
    await reload();
    await refresh();
  };

  return (
    <section aria-label={`Connection of ${feed.label}`} className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <h4 className="font-heading text-base font-semibold text-text">Connection</h4>
        {guide.unofficial && <Badge>Unofficial</Badge>}
        {guide.untested && <Badge>Untested</Badge>}
        <Button size="sm" icon="refresh" className="ml-auto" busy={testing} disabled={!feed.enabled || !configured} onClick={() => void test()}>
          {testing ? "Testing" : "Test"}
        </Button>
      </div>

      {guide.access === "agy" ? (
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <p className="min-w-0 flex-1 basis-52 text-text">{from ? `The latest reading came from ${from}.` : "Read by Google's agy command, here or on another computer."}</p>
          <Button size="sm" iconEnd="chevron-down" onClick={showAntigravity}>
            Where it is read
          </Button>
        </div>
      ) : guide.flag ? (
        <div className="flex items-start gap-2.5 text-sm">
          <Icon name={secrets[guide.flag]?.source === "env" ? "lock" : "prompt"} className="text-dim" />
          <div>
            <p className="font-medium text-text">Uses the login on this server</p>
            {secrets[guide.flag]?.source === "env" && (
              <p className="text-[0.8125rem] text-dim">
                Read-only here. It is turned on in the server&apos;s environment as <code className="t-num text-text">{guide.flag}</code>. To stop it, take that out there and restart, or switch the feed off.
              </p>
            )}
          </div>
        </div>
      ) : (
        guide.fields.map((field) => <SecretFieldCard key={field.key} field={field} configured={configured} />)
      )}

      {checkError && (
        <p role="alert" className="flex gap-2 text-sm text-crit">
          <Icon name="crit" size={18} className="mt-px" />
          {checkError}
        </p>
      )}
      <div role="status">
        {!feed.enabled ? (
          <p className="text-[0.8125rem] text-dim">Switch the feed on to test it.</p>
        ) : (
          configured && health && health.checkedAt !== undefined && !from && (health.code === "ok" || isProblem(health.code)) && <CheckResult health={health} />
        )}
      </div>

      <Disclosure title="How it gets its numbers">
        <div className="flex flex-col gap-3">
          <p className="max-w-prose text-text">{PROVIDER_NOTES[feed.source]}</p>
          <TrustNotes guide={guide} />
        </div>
      </Disclosure>

      {removable.length > 0 && guide.access !== "agy" && (
        <Button variant="quiet" size="sm" icon="unlink" className="-ml-3 self-start" disabled={busy} onClick={() => setAsking(true)}>
          Disconnect {guide.name}
        </Button>
      )}
      <Dialog
        open={asking}
        onClose={() => setAsking(false)}
        dismissible={!busy}
        title={`Disconnect ${guide.name}?`}
        description={`${names} will stop reporting and leave this list and your screens. ${guide.flag ? "The login itself is not touched." : "What you saved is deleted from this server."} Names, colours and marks are kept in case you add it again.`}
        footer={
          <>
            <Button data-autofocus disabled={busy} onClick={() => setAsking(false)}>
              Keep it
            </Button>
            <Button variant="danger" busy={busy} onClick={() => void disconnect()}>
              Disconnect
            </Button>
          </>
        }
      />
    </section>
  );
}
