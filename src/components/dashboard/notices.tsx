"use client";

import { useState } from "react";
import { Button, Icon, useToast, type IconName } from "@/components/ui";
import { whenWords } from "@/lib/insights";
import { cn } from "@/lib/utils";
import { ago } from "./glance";

function Notice({ tone, icon, title, children, action }: { tone: "warn" | "crit"; icon: IconName; title: string; children: React.ReactNode; action: React.ReactNode }) {
  return (
    <div className={cn("flex flex-wrap items-center gap-x-4 gap-y-3 rounded-md border px-4 py-3", tone === "crit" ? "border-crit/60 bg-soft-crit" : "border-warn/60 bg-soft-warn")}>
      <Icon name={icon} size={22} className={cn("shrink-0", tone === "crit" ? "text-crit" : "text-warn")} />
      <div className="min-w-0 flex-1 basis-64 text-sm text-text">
        <p className="font-heading text-base font-semibold">{title}</p>
        <p className="text-pretty">{children}</p>
      </div>
      {action}
    </div>
  );
}

/** The numbers below are the last ones that arrived; this says from when. */
export function DownNotice({ error, readAt, now, everyMs, onRetry }: { error: string; readAt: number; now: number; everyMs: number; onRetry: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const retry = async () => {
    setBusy(true);
    await onRetry();
    setBusy(false);
  };
  return (
    <div role="alert">
      <Notice tone="crit" icon="unlink" title={`No connection. These numbers are from ${whenWords(readAt, now).replace(/^at /, "")}, ${ago(Math.max(0, now - readAt))}.`} action={<Button icon="refresh" busy={busy} onClick={() => void retry()}>Try now</Button>}>
        {error} Check that the usage monitor is running. This page tries again every {Math.round(everyMs / 1000)} seconds.
      </Notice>
    </div>
  );
}

/** Turns demo mode on or off. Resolves to whether it worked, and says so when it did not. */
export function useDemoSwitch(refresh: () => Promise<void>) {
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const setDemo = async (demo: boolean) => {
    setBusy(true);
    try {
      const res = await fetch("/api/config", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ demo }) });
      if (!res.ok) throw new Error(`The server answered with an error (${res.status}).`);
      await refresh();
    } catch (error) {
      toast({ title: demo ? "The demo could not be started" : "The demo could not be stopped", detail: error instanceof TypeError ? "The server did not answer." : (error as Error).message, tone: "crit" });
    } finally {
      setBusy(false);
    }
  };
  return { busy, setDemo };
}

export function DemoNotice({ refresh }: { refresh: () => Promise<void> }) {
  const { busy, setDemo } = useDemoSwitch(refresh);
  return (
    <Notice tone="warn" icon="play" title="Demo mode: every number here is made up" action={<Button busy={busy} onClick={() => void setDemo(false)}>Leave demo mode</Button>}>
      Your screens show the same invented numbers. Real readings are paused until you leave.
    </Notice>
  );
}
