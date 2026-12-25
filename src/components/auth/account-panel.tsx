"use client";

import { useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { PasswordInput } from "@/components/ui/field";
import { Card, CardHeader } from "@/components/ui/surface";
import { useToast } from "@/components/ui/toast";
import { clockText } from "@/lib/needle";
import { newPasswordError, NewPasswordFields, type NewPasswordError } from "./new-password";
import { AccountName } from "./parts";
import { postAuth, type AuthRefusal } from "./session";
import { useCapsLock } from "./use-caps-lock";
import { useLockout } from "./use-lockout";

const messageOf = (answer: AuthRefusal) =>
  answer.kind === "offline"
    ? "The server did not answer. Check that it is running, then try again."
    : answer.kind === "locked"
      ? "Too many attempts. Wait a moment, then try again."
      : answer.message;

function ChangePassword() {
  const { toast } = useToast();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [currentError, setCurrentError] = useState<string | null>(null);
  const [nextError, setNextError] = useState<NewPasswordError>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [lock, startLock] = useLockout();
  const caps = useCapsLock();
  const currentField = useRef<HTMLInputElement>(null);
  const nextField = useRef<HTMLInputElement>(null);
  const confirmField = useRef<HTMLInputElement>(null);

  const clearErrors = () => {
    setCurrentError(null);
    setNextError(null);
    setFormError(null);
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || lock) return;
    clearErrors();
    if (!current) {
      setCurrentError("Enter your current password.");
      currentField.current?.focus();
      return;
    }
    const problem =
      newPasswordError(next, confirm) ??
      (next === current ? ({ field: "next", message: "Choose a password that is different from the current one." } as const) : null);
    if (problem) {
      setNextError(problem);
      (problem.field === "next" ? nextField : confirmField).current?.focus();
      return;
    }
    setBusy(true);
    const answer = await postAuth("password", { current, next });
    setBusy(false);
    if (answer.ok) {
      setCurrent("");
      setNext("");
      setConfirm("");
      toast({ title: "Password changed", detail: "Every other browser has been signed out.", tone: "ok" });
      return;
    }
    if (answer.kind === "locked") startLock(answer.seconds);
    else if (answer.kind === "refused" && answer.status === 401) window.location.reload();
    else if (answer.kind === "refused" && answer.field === "current") {
      setCurrentError(answer.message);
      currentField.current?.focus();
      currentField.current?.select();
    } else setFormError(messageOf(answer));
  };

  return (
    <Card>
      <CardHeader title="Change password" description="Other browsers are signed out. This one stays signed in." icon="key" />
      <form method="post" onSubmit={(event) => void submit(event)} onChange={clearErrors} className="flex max-w-sm flex-col gap-4">
        <AccountName />
        <PasswordInput
          ref={currentField}
          label="Current password"
          name="current-password"
          autoComplete="current-password"
          value={current}
          onValueChange={setCurrent}
          error={currentError}
        />
        <NewPasswordFields
          next={next}
          confirm={confirm}
          onNext={setNext}
          onConfirm={setConfirm}
          error={nextError}
          nextRef={nextField}
          confirmRef={confirmField}
          caps={caps}
        />
        {formError && (
          <p role="alert" className="text-sm text-crit">
            {formError}
          </p>
        )}
        {lock && (
          <p className="text-sm text-text">
            <span role="status">Too many attempts. You can try again in </span>
            <span role="timer" className="t-num text-base text-warn">
              {clockText(lock.left)}
            </span>
          </p>
        )}
        <Button type="submit" variant="primary" className="self-start" busy={busy} disabled={Boolean(lock)}>
          {busy ? "Changing" : "Change password"}
        </Button>
      </form>
    </Card>
  );
}

function SignOutEverywhere() {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const signOut = async () => {
    setBusy(true);
    setError(null);
    const answer = await postAuth("logout-all");
    // 401: this browser's session had already ended, which is where the button leads.
    if (answer.ok || (answer.kind === "refused" && answer.status === 401)) {
      window.location.reload();
      return;
    }
    setBusy(false);
    setError(messageOf(answer));
  };

  return (
    <Card>
      <CardHeader
        title="Sign out everywhere"
        description="Ends the session in every browser, including this one. Use it if you left yourself signed in somewhere. The displays keep working."
        icon="logout"
      />
      <Button
        onClick={() => {
          setError(null);
          setOpen(true);
        }}
      >
        Sign out everywhere
      </Button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        dismissible={!busy}
        title="Sign out everywhere?"
        description="You will need the password to come back, here too. It stays the same."
        footer={
          <>
            <Button onClick={() => setOpen(false)} disabled={busy} data-autofocus>
              Stay signed in
            </Button>
            <Button variant="danger" busy={busy} onClick={() => void signOut()}>
              {busy ? "Signing out" : "Sign out everywhere"}
            </Button>
          </>
        }
      >
        {error && (
          <p role="alert" className="text-crit">
            {error}
          </p>
        )}
      </Dialog>
    </Card>
  );
}

/** Password and sessions, for the settings page. Needs nothing around it but a signed-in page. */
export function AccountPanel() {
  return (
    <div className="flex flex-col gap-4">
      <ChangePassword />
      <SignOutEverywhere />
    </div>
  );
}
