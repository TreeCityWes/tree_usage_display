"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/choice";
import { PasswordInput } from "@/components/ui/field";
import { Icon } from "@/components/ui/icon";
import { clockText } from "@/lib/needle";
import { Instrument } from "./instrument";
import type { NeedleDriver } from "./needle-driver";
import { AccountName, Arrive, hasKeyboard, Heading } from "./parts";
import { postAuth, type AuthRefusal } from "./session";
import { useCapsLock } from "./use-caps-lock";
import { useLockout } from "./use-lockout";

const STAY_KEY = "auth-stay";
function staysSignedIn(): boolean {
  try {
    return localStorage.getItem(STAY_KEY) !== "0";
  } catch {
    return true;
  }
}

export type SignInProps = {
  driver: NeedleDriver;
  /** The session ended while the page was in use. */
  ended: boolean;
  onSignedIn: () => void;
  /** True when the whole screen changes because of it. */
  onRefused: (answer: AuthRefusal) => boolean;
  leaving: boolean;
};

export function SignIn({ driver, ended, onSignedIn, onRefused, leaving }: SignInProps) {
  const [password, setPassword] = useState("");
  const [stay, setStay] = useState(staysSignedIn);
  const [error, setError] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);
  const [busy, setBusy] = useState(false);
  const [released, setReleased] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const caps = useCapsLock();
  const [lock, startLock] = useLockout(
    useCallback(() => {
      setReleased(true);
      if (hasKeyboard()) field.current?.focus();
    }, []),
  );

  useEffect(() => {
    if (hasKeyboard()) field.current?.focus({ preventScroll: true });
  }, []);

  // While locked out, the gauge is the countdown.
  const level = leaving ? 1 : lock ? lock.left / lock.total : busy ? 0.55 : 0;
  useEffect(() => driver.setLevel(level), [driver, level]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || lock || leaving) return;
    setReleased(false);
    if (!password) {
      setError("Enter the admin password.");
      field.current?.focus();
      return;
    }
    setBusy(true);
    const answer = await postAuth("login", { password, remember: stay });
    setBusy(false);
    setOffline(!answer.ok && answer.kind === "offline");
    if (answer.ok) {
      setError(null);
      onSignedIn();
      return;
    }
    if (onRefused(answer)) return;
    if (answer.kind === "locked") {
      setError(null);
      startLock(answer.seconds);
      return;
    }
    if (answer.kind === "offline") {
      setError("The server did not answer. Check that it is running and that you are on its network.");
      return;
    }
    driver.reach(0.96, 260);
    setError(answer.kind === "refused" && answer.status === 401 ? "Wrong password." : answer.message);
    // Selected, so typing replaces it and one arrow key keeps it.
    field.current?.focus();
    field.current?.select();
  };

  const capsNote = (
    <span className="inline-flex items-center gap-1.5 text-warn">
      <Icon name="warn" size={16} />
      Caps Lock is on
    </span>
  );

  return (
    <Instrument driver={driver} lamps={{ caps, wait: Boolean(lock), link: offline }} alarm={Boolean(lock)} leaving={leaving}>
      <Arrive>
        {lock ? (
          <div className="mb-4" role="timer">
            <p className="t-num text-5xl leading-none text-warn">{clockText(lock.left)}</p>
            <h1 className="mt-2 font-heading text-lg leading-snug font-semibold text-text">Too many attempts</h1>
            <p className="mt-0.5 text-sm text-dim">You can try again when the gauge reaches zero.</p>
          </div>
        ) : (
          <Heading note={ended ? "Your session ended. Sign in to carry on where you were." : undefined}>Sign in</Heading>
        )}
        <form method="post" onSubmit={(event) => void submit(event)} className="flex flex-col gap-3">
          <AccountName />
          <PasswordInput
            ref={field}
            label="Admin password"
            name="password"
            autoComplete="current-password"
            enterKeyHint="go"
            className="h-12 sm:text-base"
            value={password}
            onValueChange={(value) => {
              setPassword(value);
              setError(null);
              setReleased(false);
              driver.tap();
            }}
            error={error && (caps ? `${error} Caps Lock is on.` : error)}
            hint={caps ? capsNote : released ? "You can try again now." : undefined}
          />
          <Switch
            label="Stay signed in"
            hint={stay ? "For 7 days after your last visit." : "Only until you close this browser."}
            checked={stay}
            onCheckedChange={(next) => {
              setStay(next);
              try {
                localStorage.setItem(STAY_KEY, next ? "1" : "0");
              } catch {
                // Private mode: the choice counts for this sign-in only.
              }
            }}
          />
          <Button type="submit" variant="primary" size="lg" block busy={busy} disabled={Boolean(lock)}>
            {lock ? "Wait to try again" : busy ? "Checking" : offline ? "Try again" : "Sign in"}
          </Button>
        </form>
        <p role="status" className="sr-only">
          {lock ? `Too many attempts. Wait ${Math.ceil(lock.total)} seconds before trying again.` : released ? "You can try again now." : ""}
        </p>
      </Arrive>
    </Instrument>
  );
}
