import type { KeyboardEvent } from "react";

/**
 * Keyboard for a gallery of `role="radio"` buttons laid out in a grid, for the
 * group's onKeyDown. Left and right follow the reading order, up and down go to
 * the nearest card in the next row, Home and End to the ends; moving selects,
 * as radio buttons do. Enter on the selected card calls `onConfirm`.
 */
export function radioGridKeys(event: KeyboardEvent<HTMLElement>, onConfirm?: () => void) {
  const radios = [...event.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]')];
  const at = radios.indexOf(document.activeElement as HTMLElement);
  if (at < 0 || event.metaKey || event.ctrlKey || event.altKey) return;
  if (event.key === "Enter") {
    if (radios[at].getAttribute("aria-checked") !== "true" || !onConfirm) return;
    event.preventDefault();
    onConfirm();
    return;
  }
  const to = target(event.key, radios, at);
  if (to === undefined) return;
  event.preventDefault();
  to?.focus();
  to?.click();
}

/** The card a key leads to; null when it is a movement key with nowhere to go. */
function target(key: string, radios: HTMLElement[], at: number): HTMLElement | null | undefined {
  if (key === "ArrowRight") return radios[(at + 1) % radios.length];
  if (key === "ArrowLeft") return radios[(at - 1 + radios.length) % radios.length];
  if (key === "Home") return radios[0];
  if (key === "End") return radios[radios.length - 1];
  if (key !== "ArrowUp" && key !== "ArrowDown") return undefined;
  const from = radios[at].getBoundingClientRect();
  const down = key === "ArrowDown";
  let best: { el: HTMLElement; row: number; off: number } | null = null;
  for (const el of radios) {
    const box = el.getBoundingClientRect();
    const row = down ? box.top - from.top : from.top - box.top;
    if (row < from.height / 2) continue;
    const off = Math.abs(box.left + box.width / 2 - from.left - from.width / 2);
    if (!best || row < best.row - 4 || (row < best.row + 4 && off < best.off)) best = { el, row, off };
  }
  return best?.el ?? null;
}

/** Roving tab stop: the selected card, or the first when the selected one is not listed. */
export function tabStop(keys: readonly string[], selected: string): string | undefined {
  return keys.includes(selected) ? selected : keys[0];
}
