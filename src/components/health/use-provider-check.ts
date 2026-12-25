"use client";

import { useCallback, useState } from "react";
import type { CollectorProviderStatus, CollectorStatus, FeedSource } from "@/lib/types";

export type ProviderCheck = {
  /** The provider being checked, "all", or null. */
  checking: FeedSource | "all" | null;
  /** Why the last check could not run at all. A provider that still fails is not an error here. */
  error: string | null;
  /** Checks one provider, or all of them, now. Resolves to that provider's new health. */
  check: (source?: FeedSource) => Promise<CollectorProviderStatus | undefined>;
};

/** "Check now" and "Test" buttons: runs POST /api/collect and hands the fresh status to `onStatus`. */
export function useProviderCheck(onStatus: (status: CollectorStatus) => void): ProviderCheck {
  const [checking, setChecking] = useState<ProviderCheck["checking"]>(null);
  const [error, setError] = useState<string | null>(null);
  const check = useCallback(
    async (source?: FeedSource) => {
      setChecking(source ?? "all");
      setError(null);
      try {
        const res = await fetch(`/api/collect${source ? `?source=${encodeURIComponent(source)}` : ""}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
        });
        if (!res.ok) {
          setError(res.status === 401 ? "Sign in to check a provider." : `The server could not run the check (${res.status}). Try again.`);
          return undefined;
        }
        const { provider, ...status } = (await res.json()) as CollectorStatus & { provider?: CollectorProviderStatus };
        onStatus(status);
        return provider;
      } catch {
        setError("The server did not answer. Check that it is running, then try again.");
        return undefined;
      } finally {
        setChecking(null);
      }
    },
    [onStatus],
  );
  return { checking, error, check };
}
