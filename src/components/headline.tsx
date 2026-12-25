import type { ReactNode } from "react";
import { StatusIcon } from "@/components/ui";
import { LEVEL_STATUS } from "@/components/insights/outlook";
import type { OutlookLevel, Summary } from "@/lib/insights";

const LEVEL_WORD: Record<OutlookLevel, string> = { ok: "On track", warn: "Needs an eye", crit: "Needs attention", unknown: "Not known" };

/** The one sentence that answers "how am I doing", as the page's h1. The dashboard and Insights open with the same one. */
export function Headline({ summary, children }: { summary: Summary; children?: ReactNode }) {
  return (
    <div className="flex max-w-5xl items-start gap-3 sm:gap-4">
      <StatusIcon state={LEVEL_STATUS[summary.level]} label={LEVEL_WORD[summary.level]} size={38} className="mt-0.5 size-8 shrink-0 sm:size-[2.4rem] [@media(max-height:30rem)]:size-8" />
      <div className="min-w-0">
        <h1 className="font-heading text-[1.65rem] leading-[1.18] font-semibold text-balance text-text sm:text-4xl sm:leading-[1.15] [@media(max-height:30rem)]:text-2xl">{summary.sentence}</h1>
        <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-base text-dim">{children}</div>
      </div>
    </div>
  );
}
