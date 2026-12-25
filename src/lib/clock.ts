/** Advance the server's HH:MM:SS using elapsed time, preserving its time zone. */
export function advanceClock(time: string | undefined, elapsedMs: number): string {
  if (!time || !/^\d{2}:\d{2}:\d{2}$/.test(time)) return "--:--:--";
  const [hour, minute, second] = time.split(":").map(Number);
  if (hour > 23 || minute > 59 || second > 59) return "--:--:--";
  const elapsed = Number.isFinite(elapsedMs) ? Math.max(0, Math.floor(elapsedMs / 1000)) : 0;
  const total = (hour * 3600 + minute * 60 + second + elapsed) % 86400;
  return [Math.floor(total / 3600), Math.floor(total / 60) % 60, total % 60]
    .map((value) => String(value).padStart(2, "0"))
    .join(":");
}

/** The payload's `ck`: how to print the clock. Undefined is 24-hour with seconds. */
export type ClockFormat = "12" | "12s" | "24s" | undefined;

/**
 * `HH:MM:SS` as the clock setting prints it, with AM or PM apart so a screen can
 * set it smaller. `short` leaves the seconds off whatever the setting says.
 */
export function clockFace(time: string, format?: ClockFormat, short = false): { text: string; suffix: "" | "AM" | "PM" } {
  const text = short || format === "12s" || format === "24s" ? time.slice(0, 5) : time;
  const hour = Number(time.slice(0, 2));
  if ((format !== "12" && format !== "12s") || !/^\d{2}:/.test(time)) return { text, suffix: "" };
  return { text: `${hour % 12 || 12}${text.slice(2)}`, suffix: hour < 12 ? "AM" : "PM" };
}
