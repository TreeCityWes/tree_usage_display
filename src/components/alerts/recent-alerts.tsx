"use client";

import { useState } from "react";
import { useConfig } from "@/components/settings/use-config";
import { Button, Card, CardHeader, EmptyState, StatusIcon, type StatusState } from "@/components/ui";
import { clockTime, SERVICE_NAMES, type AlertLogEntry, type AlertsPayload } from "@/lib/alert-message";

const FIRST = 6;
const LEVEL: Record<AlertLogEntry["level"], { state: StatusState; label: string }> = {
  crit: { state: "crit", label: "Critical" },
  warn: { state: "warn", label: "Warning" },
  ok: { state: "ok", label: "Good news" },
  info: { state: "off", label: "Test" },
};

const takers = (entry: AlertLogEntry) => [...new Set(entry.results.filter((r) => r.ok).map((r) => SERVICE_NAMES[r.service]))].join(", ");

function outcome(entry: AlertLogEntry): string {
  const tries = entry.attempts ? ` after ${entry.attempts} tries` : "";
  switch (entry.status) {
    case "partial":
      return `Sent to ${takers(entry)}`;
    case "sent":
      return `Sent to ${takers(entry)}${tries}`;
    case "failed":
      return `Not delivered${tries}`;
    case "held":
      return "Waiting for quiet hours to end";
    case "summary":
      return "Sent in the quiet hours summary";
    case "none":
      return "Not sent, there was nowhere to send it";
  }
}

/** The last alerts and what became of each. */
export function RecentAlerts({ data }: { data: AlertsPayload | null }) {
  const { config } = useConfig();
  const [all, setAll] = useState(false);
  if (!data) return null;
  const h12 = config?.clock?.h12 === true;
  const log = all ? data.log : data.log.slice(0, FIRST);

  return (
    <Card pad="none" aria-labelledby="alerts-recent">
      <CardHeader
        id="alerts-recent"
        title="Recent alerts"
        className="mb-0 px-4 pt-4 pb-3 sm:px-5 sm:pt-5"
        description={data.held ? `${data.held === 1 ? "1 alert is" : `${data.held} alerts are`} waiting for quiet hours to end.` : undefined}
      />
      {log.length === 0 ? (
        <EmptyState icon="bell" title="No alerts yet" className="pt-4">
          The last 50 are listed here, with where they went and what went wrong if one could not be delivered.
        </EmptyState>
      ) : (
        <ul className="divide-y divide-line border-t border-line">
          {log.map((entry) => (
            <li key={entry.id} className="flex gap-3 px-4 py-3 sm:px-5">
              <StatusIcon {...LEVEL[entry.level]} size={18} className="mt-px" />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                  <p className="min-w-0 text-sm font-medium break-words text-text">{entry.title}</p>
                  <time dateTime={new Date(entry.at).toISOString()} className="t-num text-xs text-dim">
                    {clockTime(entry.at, data.now, h12)}
                  </time>
                </div>
                {(entry.items.length > 1 || entry.kind === "summary") && (
                  <ul className="mt-0.5 text-[0.8125rem] text-dim">
                    {entry.items.map((item, i) => (
                      <li key={i} className="break-words">
                        {item.headline}
                      </li>
                    ))}
                  </ul>
                )}
                <p className="text-[0.8125rem] text-dim">{outcome(entry)}</p>
                {entry.results
                  .filter((r) => !r.ok)
                  .map((r) => (
                    <p key={r.key} className="mt-1 flex gap-1.5 text-[0.8125rem] leading-snug text-text">
                      <StatusIcon state="crit" label="Not delivered" className="mt-px" />
                      <span className="min-w-0 break-words">
                        {SERVICE_NAMES[r.service]}: {r.detail}
                      </span>
                    </p>
                  ))}
              </div>
            </li>
          ))}
        </ul>
      )}
      {data.log.length > FIRST && (
        <div className="border-t border-line px-4 py-2.5 sm:px-5">
          <Button size="sm" variant="quiet" aria-expanded={all} onClick={() => setAll((v) => !v)}>
            {all ? "Show fewer" : `Show all ${data.log.length}`}
          </Button>
        </div>
      )}
    </Card>
  );
}
