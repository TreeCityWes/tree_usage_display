import { lasted, sameCause } from "@/lib/collectors/health";
import type { CollectorProviderStatus } from "@/lib/types";

/** "14:05" today, "4 Dec, 14:05" otherwise, in the reader's own format. */
export function when(at: number, now: number): string {
  const date = new Date(at);
  const time = date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  if (date.toDateString() === new Date(now).toDateString()) return time;
  return `${date.toLocaleDateString(undefined, { day: "numeric", month: "short" })}, ${time}`;
}

/** How long it has been failing, and how old the reading on screen is. */
export function sinceText(p: CollectorProviderStatus, now: number): string {
  const failing = p.since === undefined ? "" : now - p.since < 60_000 ? "Started just now." : `Not working for ${lasted(now - p.since)}.`;
  const reading = p.lastOkAt === undefined ? "There has been no reading yet." : `The screens still show the reading from ${when(p.lastOkAt, now)}.`;
  return [failing, reading].filter(Boolean).join(" ");
}

export type ProblemGroup = { lead: CollectorProviderStatus; others: CollectorProviderStatus[] };

/** Feeds that share a login fail together: one problem, one fix. Keeps the order given. */
export function groupProblems(problems: readonly CollectorProviderStatus[]): ProblemGroup[] {
  const groups: ProblemGroup[] = [];
  for (const p of problems) {
    const group = groups.find(({ lead }) => sameCause(lead, p));
    if (group) group.others.push(p);
    else groups.push({ lead: p, others: [] });
  }
  return groups;
}
