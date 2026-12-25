"use client";

import { minutesOfDay, timeLabel } from "@/lib/day-clock";
import { Icon } from "@/components/ui";
import { useConfig } from "./use-config";
import { useServer, useServerNow } from "./use-server";

/** Whose clock the times are on. Says more when this browser is in another time zone. */
export function ZoneNote({ className }: { className?: string }) {
  const { config } = useConfig();
  const { info } = useServer();
  const now = useServerNow();
  if (!info || now === null) return null;
  const h12 = config?.clock?.h12 === true;
  const here = -new Date(now).getTimezoneOffset();
  const there = timeLabel(minutesOfDay(now, info.offsetMin), h12);
  const same = here === info.offsetMin;
  return (
    <p className={`flex gap-1.5 text-[0.8125rem] leading-snug ${same ? "text-dim" : "text-text"} ${className ?? ""}`}>
      <Icon name={same ? "info" : "warn"} size={16} className={same ? "mt-px" : "mt-px text-warn"} />
      <span>
        {same
          ? `Times follow the server's clock, now ${there}.`
          : `These are the server's times, not yours. It is ${there} there (${info.zone.replaceAll("_", " ")}) and ${timeLabel(minutesOfDay(now, here), h12)} where you are.`}
      </span>
    </p>
  );
}
