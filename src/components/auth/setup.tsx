"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Tabs } from "@/components/ui/choice";
import { CopyButton } from "@/components/ui/copy-button";
import { Icon, type IconName } from "@/components/ui/icon";
import { clockText } from "@/lib/needle";
import { passwordStrength } from "@/lib/password-strength";
import { SETUP_CODE_LENGTH } from "@/lib/setup-code";
import { cn } from "@/lib/utils";
import { CodeInput } from "./code-input";
import { Instrument } from "./instrument";
import type { NeedleDriver } from "./needle-driver";
import { newPasswordError, NewPasswordFields, PASSWORD_MIN, type NewPasswordError } from "./new-password";
import { AccountName, Arrive, hasKeyboard, Heading } from "./parts";
import { postAuth, type AuthRefusal } from "./session";
import { useCapsLock } from "./use-caps-lock";
import { useLockout } from "./use-lockout";

function Step({ now }: { now: 1 | 2 | 3 }) {
  return (
    <div className="mb-3 flex items-center gap-2.5">
      <p className="t-label text-dim">Step {now} of 3</p>
      <span aria-hidden="true" className="flex gap-1">
        {[1, 2, 3].map((n) => (
          <span key={n} className={cn("h-1.5 w-6 rounded-[2px]", n <= now ? "bg-primary" : "bg-line")} />
        ))}
      </span>
    </div>
  );
}

function Command({ children, label }: { children: string; label: string }) {
  return (
    <div className="flex items-center gap-1 rounded-sm border border-line bg-well py-0.5 pr-0.5 pl-3">
      <code className="t-num min-w-0 flex-1 py-1.5 text-[0.8125rem] leading-snug [overflow-wrap:anywhere] text-text">{children}</code>
      <CopyButton value={children} label={label} iconOnly size="md" />
    </div>
  );
}

function WhereIsTheCode() {
  const [tab, setTab] = useState("terminal");
  const body = (text: ReactNode, command?: string, after?: ReactNode) => (
    <div className="flex min-h-36 flex-col gap-2.5 text-sm text-dim">
      <p>{text}</p>
      {command && <Command label="Copy command">{command}</Command>}
      {after && <p className="text-[0.8125rem]">{after}</p>}
    </div>
  );
  return (
    <section aria-labelledby="where-code" className="mt-6">
      <h2 id="where-code" className="mb-1 text-sm font-semibold text-text">
        Where to find it
      </h2>
      <Tabs
        label="How the server runs"
        value={tab}
        onValueChange={setTab}
        items={[
          {
            id: "terminal",
            label: "Terminal",
            content: body(
              "Look for FIRST-RUN SETUP CODE in the window where you started the server. If it has scrolled away, stop the server with Ctrl+C and start it again, for example with:",
              "npm run dev",
              "Each start makes a new code. On a phone, look in Termux.",
            ),
          },
          {
            id: "docker",
            label: "Docker",
            content: body("On the server, in the folder with docker-compose.yml:", 'docker compose logs | grep "SETUP CODE" | tail -n 1'),
          },
          {
            id: "systemd",
            label: "systemd",
            content: body(
              "On the server, as the user who runs the service:",
              'journalctl --user -u usage-monitor | grep "SETUP CODE" | tail -n 1',
              "Change usage-monitor to your service's name. For a system-wide service, use sudo and leave out --user.",
            ),
          },
        ]}
      />
    </section>
  );
}

function Choice({ icon, title, note, busy }: { icon: IconName; title: string; note: string; busy?: boolean }) {
  return (
    <>
      <Icon name={icon} size={24} className="text-glow" />
      <span className="min-w-0 flex-1">
        <span className="block text-base font-semibold text-text">{title}</span>
        <span className="block text-[0.8125rem] leading-snug text-dim">{busy ? "Turning it on" : note}</span>
      </span>
      <Icon name="chevron-right" size={18} className="text-dim" />
    </>
  );
}
const CHOICE = "flex w-full cursor-pointer items-center gap-3.5 rounded-sm border border-edge bg-raised px-4 py-3 text-left hover:border-focus hover:bg-soft-accent";

/** Step 3. The visitor is signed in by now; every choice leads into the app. */
function WhatNext({ onEnter }: { onEnter: () => void }) {
  const pathname = usePathname();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const heading = useRef<HTMLDivElement>(null);
  useEffect(() => heading.current?.focus({ preventScroll: true }), []);

  const go = (href: string) => {
    // On the page already: only its section changes, so open it now.
    if (href.split("#")[0] === pathname) onEnter();
    router.push(href);
  };
  const demo = async () => {
    setBusy(true);
    setFailed(false);
    try {
      const res = await fetch("/api/config", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ demo: true }),
      });
      if (!res.ok) throw new Error(String(res.status));
      go("/");
    } catch {
      setBusy(false);
      setFailed(true);
    }
  };

  return (
    <Arrive>
      <div ref={heading} tabIndex={-1} className="outline-none">
        <Step now={3} />
        <Heading note="Your password is set and you are signed in. What would you like to do first?">This monitor is yours</Heading>
      </div>
      <ul className="flex flex-col gap-2">
        <li>
          <button type="button" className={CHOICE} onClick={() => go("/config#feeds")}>
            <Choice icon="key" title="Add a provider" note="Connect an AI plan or API key to see its usage." />
          </button>
        </li>
        <li>
          <button type="button" className={CHOICE} aria-disabled={busy || undefined} onClick={() => !busy && void demo()}>
            <Choice icon="play" title="Try demo mode" note="Made-up numbers on every screen. Turn it off in Settings." busy={busy} />
          </button>
        </li>
        <li>
          <Link href="/display" target="_blank" className={CHOICE}>
            <Choice icon="screen" title="Open the display" note="The full-screen view for a spare phone or tablet. Opens a new tab." />
          </Link>
        </li>
      </ul>
      {failed && (
        <p role="alert" className="mt-3 text-sm text-crit">
          Demo mode could not be turned on. Try again, or turn it on later in Settings.
        </p>
      )}
      <Button variant="quiet" className="mt-3 -ml-4" iconEnd="chevron-right" onClick={onEnter}>
        {pathname === "/" ? "Go to the dashboard" : "Continue to the page you opened"}
      </Button>
    </Arrive>
  );
}

export type SetupProps = {
  driver: NeedleDriver;
  onClaimed: () => void;
  /** Leave the last step for the page itself. */
  onEnter: () => void;
  /** True when the whole screen changes because of it. */
  onRefused: (answer: AuthRefusal) => boolean;
  leaving: boolean;
};

const OFFLINE = "The server did not answer. Check that it is running, then try again.";

export function Setup({ driver, onClaimed, onEnter, onRefused, leaving }: SetupProps) {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [code, setCode] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [codeError, setCodeError] = useState<string | null>(null);
  const [passwordError, setPasswordError] = useState<NewPasswordError>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [lock, startLock] = useLockout();
  const caps = useCapsLock();
  const codeField = useRef<HTMLInputElement>(null);
  const nextField = useRef<HTMLInputElement>(null);
  const confirmField = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (hasKeyboard()) (step === 1 ? codeField : nextField).current?.focus({ preventScroll: true });
  }, [step]);

  // The gauge follows the step: characters entered, then strength, then full.
  const level = lock
    ? lock.left / lock.total
    : step === 1
      ? code.length / SETUP_CODE_LENGTH
      : step === 2
        ? passwordStrength(next, PASSWORD_MIN).level / 4
        : 1;
  useEffect(() => driver.setLevel(level), [driver, level]);

  /** Shared handling of a refusal; true when there is nothing left to show in the form. */
  const refused = (answer: AuthRefusal): answer is Extract<AuthRefusal, { kind: "locked" | "damaged" }> => {
    if (onRefused(answer)) return true;
    if (answer.kind === "locked") {
      startLock(answer.seconds);
      return true;
    }
    return false;
  };

  const checkCode = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || lock) return;
    if (code.length < SETUP_CODE_LENGTH) {
      setCodeError(code ? `The code has ${SETUP_CODE_LENGTH} characters; this is ${code.length}.` : "Enter the code from the server.");
      codeField.current?.focus();
      return;
    }
    setBusy(true);
    const answer = await postAuth("setup", { code, checkOnly: true });
    setBusy(false);
    if (answer.ok) {
      setCodeError(null);
      setStep(2);
      return;
    }
    if (refused(answer)) return;
    if (answer.kind === "offline") setCodeError(OFFLINE);
    else if (answer.kind === "refused" && answer.status === 401) {
      setCodeError("That is not the current code. It changes each time the server starts, so use the newest one.");
    } else setCodeError(answer.message);
    codeField.current?.focus();
  };

  const claim = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || lock) return;
    const problem = newPasswordError(next, confirm);
    setPasswordError(problem);
    setFormError(null);
    if (problem) {
      (problem.field === "next" ? nextField : confirmField).current?.focus();
      return;
    }
    setBusy(true);
    const answer = await postAuth("setup", { code, password: next });
    setBusy(false);
    if (answer.ok) {
      setNext("");
      setConfirm("");
      setStep(3);
      onClaimed();
      return;
    }
    if (refused(answer)) return;
    if (answer.kind === "offline") setFormError(OFFLINE);
    else if (answer.kind === "refused" && answer.status === 401) {
      setCode("");
      setCodeError("The server has restarted and made a new code. Enter the new one; your password is still filled in.");
      setStep(1);
    } else setFormError(answer.message);
  };

  const wait = lock && (
    <div className="mb-4 flex items-center gap-4 rounded-sm border border-warn bg-soft-warn px-4 py-3">
      <span role="timer" className="t-num text-3xl text-warn">
        {clockText(lock.left)}
      </span>
      <p role="status" className="text-sm text-text">
        Too many attempts. You can try again when this reaches zero.
      </p>
    </div>
  );

  return (
    <Instrument driver={driver} variant="panel" zones={false} alarm={Boolean(lock)} leaving={leaving}>
      {step === 1 && (
        <Arrive key="code">
          <Step now={1} />
          <Heading note="The server printed an 8-character code when it started. It shows that this monitor is yours to set up.">
            Set up your monitor
          </Heading>
          {wait}
          <form method="post" onSubmit={(event) => void checkCode(event)} className="flex flex-col gap-4">
            <CodeInput
              inputRef={codeField}
              value={code}
              onValueChange={(value) => {
                setCode(value);
                setCodeError(null);
              }}
              error={codeError}
            />
            <Button type="submit" variant="primary" size="lg" block busy={busy} disabled={Boolean(lock)}>
              {busy ? "Checking" : "Continue"}
            </Button>
          </form>
          <WhereIsTheCode />
        </Arrive>
      )}
      {step === 2 && (
        <Arrive key="password">
          <Step now={2} />
          <Heading note="It opens the dashboard and settings. Four or more unrelated words are easy to remember and hard to guess.">
            Choose a password
          </Heading>
          {wait}
          <form method="post" onSubmit={(event) => void claim(event)} className="flex flex-col gap-4">
            <AccountName />
            <NewPasswordFields
              next={next}
              confirm={confirm}
              onNext={(value) => {
                setNext(value);
                setPasswordError(null);
              }}
              onConfirm={(value) => {
                setConfirm(value);
                setPasswordError(null);
              }}
              error={passwordError}
              nextRef={nextField}
              confirmRef={confirmField}
              caps={caps}
            />
            {formError && (
              <p role="alert" className="text-sm text-crit">
                {formError}
              </p>
            )}
            <div className="flex gap-2">
              <Button size="lg" onClick={() => setStep(1)}>
                Back
              </Button>
              <Button type="submit" variant="primary" size="lg" className="flex-1" busy={busy} disabled={Boolean(lock)}>
                {busy ? "Saving" : "Set password"}
              </Button>
            </div>
          </form>
          <p className="mt-4 text-[0.8125rem] text-dim">
            The strength shown is an estimate from length and patterns. If you forget the password, delete data/auth.json on the server to set a new one.
          </p>
        </Arrive>
      )}
      {step === 3 && <WhatNext onEnter={onEnter} />}
    </Instrument>
  );
}
