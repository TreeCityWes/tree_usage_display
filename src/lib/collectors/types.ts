import type { CollectorWindowPatch } from "@/lib/quotas";
import type { CollectorProviderState, FixStep, HealthCode, WindowKey } from "@/lib/types";

export type CollectorWindows = Partial<Record<WindowKey, CollectorWindowPatch>>;

/**
 * What a collector says about one run. Give a `code` with every error and every
 * skip that is not "never set up": the runner adds the words and the fix from
 * health.ts. `title` and `fix` replace those where the collector knows better.
 */
export type AdapterStatus = {
  state: CollectorProviderState;
  detail: string;
  code?: HealthCode;
  title?: string;
  fix?: FixStep[];
};

/** `readAt`: when the reading was taken, for a source another computer may also report. Absent means just now. */
export type AdapterResult =
  | { status: AdapterStatus; windows?: CollectorWindows; feedId: string; readAt?: number }
  | { status: AdapterStatus; windows?: undefined; feedId?: string };
