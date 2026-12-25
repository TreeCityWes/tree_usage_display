"use client";

import { useEffect } from "react";

/** A crash must never put an error page on a live stream: show nothing and start again shortly. */
export default function OverlayError({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    console.error(error);
    const id = window.setTimeout(retry, 5000);
    return () => window.clearTimeout(id);
  }, [error, retry]);
  return <style>{"html,body{background:transparent!important;overflow:hidden!important}"}</style>;
}
