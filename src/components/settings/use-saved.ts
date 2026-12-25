import { useRef, useState } from "react";

/**
 * A setting that shows its new value at once and saves it whole. Quick changes
 * go out one at a time and only the latest is sent; when a save is refused the
 * stored value comes back.
 */
export function useSaved<T>(stored: T, save: (next: T) => Promise<boolean>): [T, (next: T) => void] {
  const [draft, setDraft] = useState<{ value: T } | null>(null);
  const latest = useRef(0);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const change = (next: T) => {
    latest.current += 1;
    const mine = latest.current;
    setDraft({ value: next });
    queue.current = queue.current.then(async () => {
      if (mine !== latest.current) return;
      await save(next);
      if (mine === latest.current) setDraft(null);
    });
  };
  return [draft ? draft.value : stored, change];
}
