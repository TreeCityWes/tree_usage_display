"use client";

import { useState, type KeyboardEvent, type PointerEvent } from "react";
import { useUiTheme } from "@/components/display-theme";
import { mixHex } from "@/lib/ui-theme";
import { cn } from "@/lib/utils";
import type { TypicalWeek } from "./usage-stats";

const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const hourWord = (h: number) => `${h % 12 === 0 ? 12 : h % 12} ${h % 24 < 12 ? "AM" : "PM"}`;
const LEVELS = 5;

/** "Most of it goes on Tuesdays, and the busiest hour is 11 AM to 12 PM." */
export function busiest(week: TypicalWeek): string {
  const top = (sums: number[]) => sums.indexOf(Math.max(...sums));
  const day = top(DAYS.map((_, d) => week.share.slice(d * 24, d * 24 + 24).reduce<number>((a, b) => a + (b ?? 0), 0)));
  const hour = top(Array.from({ length: 24 }, (_, h) => DAYS.reduce((a, _, d) => a + (week.share[d * 24 + h] ?? 0), 0)));
  return `You use the most on ${DAYS[day]}s, and between ${hourWord(hour)} and ${hourWord(hour + 1)}.`;
}

/** A real table, so every value can be read without pointing at it. */
export function WeekHeatmap({ week, label }: { week: TypicalWeek; label: string }) {
  const { tokens } = useUiTheme();
  const [active, setActive] = useState<{ slot: number; keyboard: boolean } | null>(null);
  const max = Math.max(...week.share.map((s) => s ?? 0));
  // One hue from the surface up; the lowest step already shows against it.
  const fills = Array.from({ length: LEVELS }, (_, i) => mixHex(tokens.panel, tokens["ink-accent"], 0.18 + (0.82 * i) / (LEVELS - 1)));
  const level = (share: number) => Math.min(LEVELS - 1, Math.floor((share / max) * LEVELS));
  const describe = (slot: number) => {
    const share = week.share[slot];
    const when = `${DAYS[Math.floor(slot / 24)]}, ${hourWord(slot % 24)} to ${hourWord((slot % 24) + 1)}`;
    const amount = share === null ? "nothing recorded yet" : share === 0 ? "no usage" : share < 0.1 ? "under 0.1% of a week’s usage" : `${share.toFixed(1)}% of a week’s usage`;
    return { when, amount };
  };
  const cellAt = (event: PointerEvent) => {
    // Touch keeps its first target captured, so look up what is really under the finger.
    const cell = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>("[data-slot]");
    if (cell && event.currentTarget.contains(cell)) setActive({ slot: Number(cell.dataset.slot), keyboard: false });
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape") return setActive(null);
    const move = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -24, ArrowDown: 24 }[event.key];
    if (!move) return;
    event.preventDefault();
    const peak = week.share.findIndex((s) => s === max);
    setActive({ slot: active ? (active.slot + move + 168) % 168 : peak, keyboard: true });
  };
  const shown = active && describe(active.slot);

  return (
    <div>
      <div
        role="group"
        aria-label={`${label}. Use the arrow keys to read each hour.`}
        tabIndex={0}
        className="touch-pan-y rounded-sm"
        onKeyDown={onKeyDown}
        onBlur={() => setActive(null)}
        onPointerMove={cellAt}
        onPointerDown={cellAt}
        onPointerLeave={(e) => e.pointerType === "mouse" && setActive(null)}
      >
        <table className="w-full table-fixed border-separate border-spacing-[2px]">
          <caption className="sr-only">{label}</caption>
          <thead>
            <tr>
              <th className="w-9 sm:w-11"><span className="sr-only">Day</span></th>
              {Array.from({ length: 24 }, (_, h) => (
                <th key={h} scope="col" className="relative h-5 p-0 text-left text-xs font-normal text-dim">
                  <span className="sr-only">{hourWord(h)}</span>
                  {h % 6 === 0 && <span aria-hidden="true" className="absolute top-0 left-0 whitespace-nowrap">{hourWord(h)}</span>}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {DAYS.map((day, d) => (
              <tr key={day}>
                <th scope="row" className="p-0 text-left text-xs font-normal text-dim">
                  <span aria-hidden="true">{day.slice(0, 3)}</span>
                  <span className="sr-only">{day}</span>
                </th>
                {week.share.slice(d * 24, d * 24 + 24).map((share, h) => {
                  const slot = d * 24 + h;
                  return (
                    <td
                      key={h}
                      data-slot={slot}
                      className={cn(
                        "h-6 rounded-[2px] p-0 text-center sm:h-7",
                        share === null && "border border-dashed border-line",
                        share === 0 && "bg-well",
                        active?.slot === slot && "outline-2 outline-focus",
                      )}
                      style={share ? { background: fills[level(share)] } : undefined}
                    >
                      <span className="sr-only">{share === null ? "not recorded" : `${share.toFixed(1)}%`}</span>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-x-6 gap-y-2 text-[0.8125rem] text-dim">
        <p className="min-h-5" aria-live={active?.keyboard ? "polite" : "off"}>
          {shown ? (
            <>
              <span className="font-semibold text-text">{shown.amount.charAt(0).toUpperCase() + shown.amount.slice(1)}</span> {shown.when}
            </>
          ) : (
            "Point at an hour, or tap it, to read it."
          )}
        </p>
        <div aria-hidden="true" className="flex items-center gap-1.5">
          <span>Less</span>
          <span className="size-3.5 rounded-[2px] border border-line bg-well" />
          {fills.map((fill) => <span key={fill} className="size-3.5 rounded-[2px]" style={{ background: fill }} />)}
          <span>More</span>
          {week.seen < 168 && (
            <>
              <span className="ml-3 size-3.5 rounded-[2px] border border-dashed border-edge" />
              <span>Not recorded yet</span>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
