"use client";

import { useCallback, useMemo } from "react";
import { dropFromQuery, readLocal, useLocal, useQuery, writeLocal } from "@/components/phone/local";
import { lookFromQuery, lookFromStorage, lookToStorage, mergeLooks, type PhoneLook } from "@/lib/phone-look";

const LOOK_KEY = "usage-monitor-phone-look";

/** This phone's look: the address over what it remembered. `save` changes the given keys; undefined follows the server again. */
export function useLook() {
  const stored = useLocal(LOOK_KEY);
  const query = useQuery();
  const look = useMemo(() => mergeLooks(lookFromStorage(stored), lookFromQuery(query)), [stored, query]);
  const save = useCallback((patch: PhoneLook) => {
    writeLocal(LOOK_KEY, lookToStorage({ ...lookFromStorage(readLocal(LOOK_KEY)), ...patch }));
    // The choice just made wins, so an address that says otherwise stops saying it.
    dropFromQuery(Object.keys(patch));
  }, []);
  return { look, save };
}
