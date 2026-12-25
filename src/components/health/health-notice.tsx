"use client";

import Link from "next/link";
import { Button, Icon } from "@/components/ui";
import { needsAttention, problemsFirst } from "@/lib/collectors/health";
import type { CollectorStatus, FeedSource } from "@/lib/types";
import { cn } from "@/lib/utils";
import { FixSteps } from "./fix-steps";
import { groupProblems, sinceText } from "./words";

export type HealthNoticeProps = {
  /** `collectors` from /api/snapshot or /api/collect. */
  collectors: CollectorStatus | null | undefined;
  /** The server's clock, epoch ms (`now` of the snapshot). */
  now: number;
  /** Shows "Check now". Usually `check` from useProviderCheck. */
  onCheck?: (source: FeedSource) => void;
  checking?: FeedSource | "all" | null;
  /** Where the other problems are listed. */
  moreHref?: string;
  className?: string;
};

/**
 * The one problem most in need of a person, and how to fix it. Renders nothing
 * while all is well, and gives a network hiccup ten minutes to pass first.
 */
export function HealthNotice({ collectors, now, onCheck, checking, moreHref, className }: HealthNoticeProps) {
  const groups = groupProblems(problemsFirst(collectors?.providers ?? []).filter((p) => needsAttention(p, now)));
  if (groups.length === 0) return null;
  const [{ lead, others }, ...rest] = groups;
  const also = rest.flatMap((g) => [g.lead, ...g.others]).map((p) => p.label);
  // By name, so it adds up with the marks in the Providers list.
  const more = rest.length === 1 ? `Also: ${rest[0].lead.title}` : also.length > 4 ? `${also.length} others are not working either` : `Also not working: ${also.slice(0, -1).join(", ")} and ${also.at(-1)}`;
  const busy = checking === lead.id || checking === "all";
  return (
    <section aria-label="Provider problem" className={cn("min-w-0 rounded-md border border-warn/60 bg-soft-warn p-4", className)}>
      <div className="flex gap-3">
        <Icon name="warn" size={22} className="mt-px text-warn" />
        <div className="min-w-0">
          <h2 className="font-heading text-base leading-snug font-semibold text-balance text-text">{lead.title}</h2>
          <p className="mt-0.5 text-sm text-pretty text-text">
            {sinceText(lead, now)}
            {others.length > 0 && ` This also stops ${others.map((p) => p.label).join(" and ")}.`}
          </p>
        </div>
      </div>
      <FixSteps steps={lead.fix} feed={lead.id} className="mt-3 sm:ml-[2.125rem]" />
      {(onCheck || rest.length > 0) && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-sm text-text sm:ml-[2.125rem]">
          {onCheck && (
            <Button size="sm" icon="refresh" busy={busy} onClick={() => onCheck(lead.id)}>
              {busy ? "Checking" : "Check now"}
            </Button>
          )}
          {rest.length > 0 &&
            (moreHref ? (
              <Link href={moreHref} className="hit-40 rounded-sm underline decoration-edge underline-offset-4 hover:decoration-text">
                {more}
              </Link>
            ) : (
              <span>{more}</span>
            ))}
        </div>
      )}
    </section>
  );
}
