"use client";

import { Button, ButtonLink, Card, Icon, providerIcon } from "@/components/ui";
import type { CollectorStatus } from "@/lib/types";
import { useDemoSwitch } from "./notices";

/** Nothing is set up: one thing to do, and two ways to look around first. */
export function FirstRun({ collectors, refresh }: { collectors: CollectorStatus | undefined; refresh: () => Promise<void> }) {
  const { busy, setDemo } = useDemoSwitch(refresh);
  const providers = collectors?.providers ?? [];
  return (
    <div className="flex flex-1 flex-col gap-6">
      <div>
        <h1 className="font-heading text-3xl leading-tight font-semibold text-balance text-text sm:text-4xl">See how much of each AI plan is left</h1>
        <p className="mt-2 max-w-prose text-base text-pretty text-dim">
          Connect one provider and this page tells you whether you are fine, what to use next and what is about to run out.
        </p>
      </div>
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <Card className="sm:p-7">
          <h2 className="font-heading text-2xl font-semibold text-text">Add your first provider</h2>
          <p className="mt-1.5 max-w-prose text-base text-pretty text-dim">
            If you are signed in to Claude Code, Codex or Grok on the computer that runs this server, you only have to switch it on. The others take a key.
          </p>
          <ButtonLink href="/config#feeds" variant="primary" size="lg" icon="plus" className="mt-5">Add a provider</ButtonLink>
          {providers.length > 0 && (
            <>
              <h3 className="mt-7 border-t border-line pt-5 text-sm font-medium text-text">What it can read</h3>
              <ul className="mt-3 grid grid-cols-[repeat(auto-fill,minmax(10.5rem,1fr))] gap-x-4 gap-y-2.5 text-sm text-dim">
                {providers.map((p) => (
                  <li key={p.id} className="flex min-w-0 items-center gap-2">
                    <Icon name={providerIcon(p.id)} size={18} className="shrink-0 text-accent" />
                    <span className="truncate">{p.label}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </Card>
        <div className="flex flex-col gap-5">
          <Card>
            <h2 className="font-heading text-lg font-semibold text-text">Try the demo</h2>
            <p className="mt-1 text-sm text-pretty text-dim">Fills this page and your screens with invented numbers. Leave it again with one press.</p>
            <Button icon="play" busy={busy} className="mt-4" onClick={() => void setDemo(true)}>{busy ? "Starting" : "Start the demo"}</Button>
          </Card>
          <Card>
            <h2 className="font-heading text-lg font-semibold text-text">Open the display</h2>
            <p className="mt-1 text-sm text-pretty text-dim">The full-screen view for a spare phone or tablet. It fills in as soon as a provider reports.</p>
            <ButtonLink href="/display" target="_blank" icon="screen" iconEnd="external" className="mt-4">Open display</ButtonLink>
          </Card>
        </div>
      </div>
    </div>
  );
}
