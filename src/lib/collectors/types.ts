import type { CollectorWindowPatch } from "@/lib/quotas";
import type { CollectorProviderStatus, WindowKey } from "@/lib/types";

export type CollectorWindows = Partial<Record<WindowKey, CollectorWindowPatch>>;

export type AdapterResult =
  | { status: Omit<CollectorProviderStatus, "id" | "label">; windows?: CollectorWindows; feedId: string }
  | { status: Omit<CollectorProviderStatus, "id" | "label">; windows?: undefined; feedId?: string };
