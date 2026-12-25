"use client";

import { useCallback, useState } from "react";
import { useProviderCheck } from "@/components/health";
import { useToast } from "@/components/ui";
import { isProblem } from "@/lib/collectors/health";
import type { CollectorStatus, FeedSource } from "@/lib/types";

/** Providers that are asked at all: the rest is switched off or was never set up. */
export const inUse = (collectors: CollectorStatus | null | undefined) =>
  (collectors?.providers ?? []).filter((p) => p.code !== "off" && p.code !== "not-configured");

/** "Check now" for one provider or all of them, each finishing on its own so a slow one holds nobody up. */
export function useChecks(collectors: CollectorStatus | undefined, onStatus: (status: CollectorStatus) => void, refresh: () => Promise<void>) {
  const { check, error } = useProviderCheck(onStatus);
  const { toast } = useToast();
  const [running, setRunning] = useState<ReadonlySet<FeedSource>>(new Set());

  const run = useCallback(
    async (sources: FeedSource[]) => {
      if (sources.length === 0) return;
      setRunning((now) => new Set([...now, ...sources]));
      const results = await Promise.all(
        sources.map(async (source) => {
          const result = await check(source);
          setRunning((now) => new Set([...now].filter((s) => s !== source)));
          return result;
        }),
      );
      await refresh();
      const answers = results.filter((r) => r !== undefined);
      // No answer from the server itself is reported by `error`.
      if (answers.length === 0) return;
      const failing = answers.filter((r) => isProblem(r.code));
      if (failing.length === 0) toast({ title: answers.length === 1 ? `${answers[0].label} answered` : `All ${answers.length} providers answered`, tone: "ok" });
      else toast({ title: failing.length === 1 ? failing[0].title : `${failing.length === answers.length ? `All ${failing.length}` : `${failing.length} of ${answers.length}`} providers still have a problem`, tone: "warn" });
    },
    [check, refresh, toast],
  );

  const checkAll = useCallback(() => void run(inUse(collectors).map((p) => p.id)), [run, collectors]);
  const checkOne = useCallback((source: FeedSource) => void run([source]), [run]);
  return { running, error, checkAll, checkOne };
}
export type Checks = ReturnType<typeof useChecks>;
