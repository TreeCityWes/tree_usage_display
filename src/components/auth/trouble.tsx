"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { CopyButton } from "@/components/ui/copy-button";
import { Instrument } from "./instrument";
import type { NeedleDriver } from "./needle-driver";
import { Arrive, Heading } from "./parts";

const RETRY_MS = 5000;

type Props = { driver: NeedleDriver; retry: () => Promise<void>; leaving: boolean };

function useRetry(retry: () => Promise<void>): [boolean, () => void] {
  const [busy, setBusy] = useState(false);
  return [
    busy,
    () => {
      setBusy(true);
      void retry().finally(() => setBusy(false));
    },
  ];
}

/** The page loaded but its server did not answer, or answered with something unexpected. */
export function Unreachable({ driver, retry, message, leaving }: Props & { message?: string }) {
  const [busy, tryNow] = useRetry(retry);
  useEffect(() => {
    driver.setLevel(0);
    const again = () => void retry();
    const timer = window.setInterval(again, RETRY_MS);
    window.addEventListener("online", again);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("online", again);
    };
  }, [driver, retry]);
  return (
    <Instrument driver={driver} lamps={{ link: true }} leaving={leaving}>
      <Arrive>
        <div role="alert">
          <Heading
            note={
              message
                ? message
                : "Check that the server is running and that this device is on the same network. This page tries again every few seconds."
            }
          >
            {message ? "The server has a problem" : "No answer from the server"}
          </Heading>
        </div>
        <Button variant="primary" size="lg" block icon="refresh" busy={busy} onClick={tryNow}>
          {busy ? "Trying" : "Try now"}
        </Button>
      </Arrive>
    </Instrument>
  );
}

/** data/auth.json exists but cannot be read. Setup stays closed until someone with access to the server acts. */
export function Damaged({ driver, retry, leaving }: Props) {
  const [busy, tryNow] = useRetry(retry);
  useEffect(() => driver.setLevel(0), [driver]);
  const steps = [
    "Stop the server.",
    <>
      Put back <Path /> from a backup. Without one, delete it: you choose a new password, and your feeds, keys and settings stay.
    </>,
    "Start the server, then check again here.",
  ];
  return (
    <Instrument driver={driver} variant="panel" leaving={leaving}>
      <Arrive>
        <div role="alert">
          <Heading note="The file that holds the admin password is damaged or cannot be read. Nobody can sign in until it is fixed on the server.">
            The password file needs repair
          </Heading>
        </div>
        <ol className="mb-5 flex flex-col gap-3 text-sm text-text">
          {steps.map((step, i) => (
            <li key={i} className="flex gap-3">
              <span className="t-num grid size-7 shrink-0 place-items-center rounded-sm border border-edge text-base">{i + 1}</span>
              <span className="pt-1">{step}</span>
            </li>
          ))}
        </ol>
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" size="lg" icon="refresh" busy={busy} onClick={tryNow}>
            {busy ? "Checking" : "Check again"}
          </Button>
          <CopyButton value="data/auth.json" label="Copy file name" size="lg" />
        </div>
        <p className="mt-4 text-[0.8125rem] text-dim">With Docker the file is /data/auth.json inside the monitor-data volume.</p>
      </Arrive>
    </Instrument>
  );
}

function Path() {
  return <code className="t-num rounded-[3px] bg-well px-1 py-0.5">data/auth.json</code>;
}
