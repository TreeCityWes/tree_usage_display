"use client";

import { useCallback, useEffect, useState } from "react";
import { useConfig } from "@/components/settings/use-config";
import type { AlertDeliveryResult, AlertsPayload, AlertTestPayload } from "@/lib/alert-message";

const POLL_MS = 20_000;
const JSON_HEADERS = { "content-type": "application/json" };

async function answer<T>(res: Response): Promise<T> {
  const data = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!res.ok || !data) throw new Error(data?.error || `The server answered with an error (${res.status}). Try again.`);
  return data;
}

/** The alert log and destinations, plus the two things the settings page does with them. */
export function useAlerts() {
  const { flushQueuedSave, reload: reloadConfig } = useConfig();
  const [data, setData] = useState<AlertsPayload | null>(null);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      setData(await answer<AlertsPayload>(await fetch("/api/alerts", { cache: "no-store" })));
      setError(null);
    } catch (err) {
      setError(err instanceof TypeError ? "The server did not answer. Check that it is running." : (err as Error).message);
    }
  }, []);

  useEffect(() => {
    const look = () => {
      // Every settings section stays mounted; only the open one needs fresh data.
      if (!document.hidden && window.location.hash === "#alerts") void reload();
    };
    const kick = window.setTimeout(() => void reload(), 0);
    const timer = window.setInterval(look, POLL_MS);
    window.addEventListener("hashchange", look);
    document.addEventListener("visibilitychange", look);
    return () => {
      window.clearTimeout(kick);
      window.clearInterval(timer);
      window.removeEventListener("hashchange", look);
      document.removeEventListener("visibilitychange", look);
    };
  }, [reload]);

  /** Saves addresses and tokens together; an empty value removes one. Throws with a message to show. */
  const saveSecrets = useCallback(
    async (patch: Record<string, string>) => {
      await flushQueuedSave();
      await answer(await fetch("/api/config/secrets", { method: "PUT", headers: JSON_HEADERS, body: JSON.stringify(patch) }));
      await Promise.all([reloadConfig(), reload()]);
    },
    [flushQueuedSave, reload, reloadConfig],
  );

  /** Sends a real test. Throws when it could not be sent at all, for example too many in a minute. */
  const test = useCallback(
    async (destination?: string): Promise<AlertDeliveryResult[]> => {
      const res = await fetch("/api/alerts/test", {
        method: "POST",
        headers: JSON_HEADERS,
        body: JSON.stringify(destination ? { destination } : {}),
      });
      const { results } = await answer<AlertTestPayload>(res);
      await reload();
      return results;
    },
    [reload],
  );

  return { data, error, reload, saveSecrets, test };
}

export type AlertsApi = ReturnType<typeof useAlerts>;
