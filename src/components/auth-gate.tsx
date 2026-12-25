"use client";

import { Activity, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { DisplayThemeProvider } from "@/components/display-theme";
import { Instrument } from "./auth/instrument";
import { NeedleDriver } from "./auth/needle-driver";
import { fetchSession, onSessionRefused, type AuthRefusal, type SessionStatus } from "./auth/session";
import { Setup } from "./auth/setup";
import { SignIn } from "./auth/sign-in";
import { Damaged, Unreachable } from "./auth/trouble";

/**
 * Router-style gate in front of every page: until an admin password exists the
 * only thing rendered is the first-run setup; after that, sign-in; only a live
 * session sees the app. The session rides an HttpOnly cookie, so the client
 * never touches a credential after the form submits.
 */

type Phase =
  | { at: "checking" }
  | { at: "open" }
  | { at: "sign-in"; ended: boolean }
  | { at: "setup" }
  | { at: "damaged" }
  | { at: "unreachable"; message?: string };

/** Longer than a normal answer takes, so a signed-in visitor never sees the instrument on the way in. */
const SLOW_MS = 450;
/** Matches the `leave` animation in auth.module.css. */
const LEAVE_MS = 280;
/** Coming back to a tab asks again after this long. */
const RECHECK_MS = 60_000;

/**
 * Each page has its own gate, so a tab change mounts a new one. A session seen a
 * moment ago opens the page at once, and the check runs behind it.
 */
let lastOpen = false;

export function AuthGate({ children }: { children: ReactNode }) {
  const [phase, setPhase] = useState<Phase>(() => (lastOpen ? { at: "open" } : { at: "checking" }));
  /** Once opened, the page stays mounted behind the sign-in screen, so half-typed input survives an expired session. */
  const [opened, setOpened] = useState(lastOpen);
  const [slow, setSlow] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [driver] = useState(() => new NeedleDriver());
  const phaseAt = useRef(phase.at);
  const askedAt = useRef(0);
  const scroll = useRef(0);
  const claimed = useRef(false);

  const show = useCallback(
    (next: Phase) => {
      const before = phaseAt.current;
      phaseAt.current = next.at;
      lastOpen = next.at === "open";
      if (next.at === "open") {
        setOpened(true);
        if (before !== "open" && before !== "checking") setLeaving(true);
      } else {
        if (before === "open") scroll.current = window.scrollY;
        if (next.at === "setup") setOpened(false);
        setLeaving(false);
        const wasDark = before === "checking" || before === "open";
        if (wasDark && (next.at === "sign-in" || next.at === "setup")) window.setTimeout(() => driver.selfTest(), 60);
      }
      setPhase(next);
    },
    [driver],
  );

  /** `asked`: this answer decides what to show. Otherwise it only reports changes between open and signed out. */
  const apply = useCallback(
    (status: SessionStatus, asked: boolean) => {
      const at = phaseAt.current;
      switch (status.kind) {
        case "signed-in":
          // After claiming the monitor the visitor is signed in, and leaves the last step themselves.
          if (at !== "open" && !claimed.current) show({ at: "open" });
          return;
        case "signed-out":
          if (at === "open") show({ at: "sign-in", ended: true });
          else if (at !== "sign-in") show({ at: "sign-in", ended: false });
          return;
        case "setup":
          if (at !== "setup") show({ at: "setup" });
          return;
        case "damaged":
          if (asked && at !== "damaged") show({ at: "damaged" });
          return;
        default:
          // A blip must not take an open page or a half-typed form away.
          if (asked) show({ at: "unreachable", message: status.kind === "error" ? status.message : undefined });
      }
    },
    [show],
  );

  const ask = useCallback(async () => {
    askedAt.current = Date.now();
    const status = await fetchSession();
    const at = phaseAt.current;
    apply(status, at === "checking" || at === "unreachable" || at === "damaged");
  }, [apply]);

  useEffect(() => {
    let checking = false;
    // A 401 can also mean a wrong token, so ask before taking the page away.
    const off = onSessionRefused(() => {
      if (checking || phaseAt.current !== "open") return;
      checking = true;
      void ask().finally(() => {
        checking = false;
      });
    });
    const back = () => {
      if (document.visibilityState === "visible" && Date.now() - askedAt.current > RECHECK_MS) void ask();
    };
    document.addEventListener("visibilitychange", back);
    const first = window.setTimeout(() => void ask(), 0);
    const late = window.setTimeout(() => setSlow(true), SLOW_MS);
    return () => {
      off();
      document.removeEventListener("visibilitychange", back);
      window.clearTimeout(first);
      window.clearTimeout(late);
    };
  }, [ask]);

  useEffect(() => {
    if (!leaving) return;
    // Back to where the page was before the session ended.
    window.scrollTo(0, scroll.current);
    const timer = window.setTimeout(() => setLeaving(false), LEAVE_MS);
    return () => window.clearTimeout(timer);
  }, [leaving]);

  /** The screen stays what it was while it fades out over the opened page. */
  const [screen, setScreen] = useState(phase);
  if (phase.at !== "open" && screen !== phase) setScreen(phase);

  const refused = useCallback(
    (answer: AuthRefusal): boolean => {
      if (answer.kind === "damaged") {
        show({ at: "damaged" });
        return true;
      }
      // 403: a password appeared, or went away, since the page loaded. Asking again finds the right screen.
      if (answer.kind === "refused" && answer.status === 403) void ask();
      return false;
    },
    [ask, show],
  );
  const open = useCallback(() => show({ at: "open" }), [show]);

  const onClaimed = useCallback(() => {
    claimed.current = true;
    lastOpen = true;
  }, []);

  const covered = phase.at !== "open" || leaving;
  return (
    <>
      {opened && <Activity mode={phase.at === "open" ? "visible" : "hidden"}>{children}</Activity>}
      {covered && (
        <DisplayThemeProvider root>
          {screen.at === "checking" && (
            <>
              <p role="status" className="sr-only">
                Checking your session
              </p>
              {slow && <Instrument driver={driver} power={false} />}
              <noscript>
                <p className="p-6 text-base">This page needs JavaScript. Turn it on in your browser, then reload.</p>
              </noscript>
            </>
          )}
          {screen.at === "sign-in" && (
            <SignIn driver={driver} ended={screen.ended} onSignedIn={open} onRefused={refused} leaving={leaving} />
          )}
          {screen.at === "setup" && (
            <Setup driver={driver} onClaimed={onClaimed} onEnter={open} onRefused={refused} leaving={leaving} />
          )}
          {screen.at === "damaged" && <Damaged driver={driver} retry={ask} leaving={leaving} />}
          {screen.at === "unreachable" && <Unreachable driver={driver} retry={ask} message={screen.message} leaving={leaving} />}
        </DisplayThemeProvider>
      )}
    </>
  );
}
