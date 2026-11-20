"use client";

import { useCallback, useEffect, useId, useState } from "react";
import { phosphor } from "@/lib/theme";

/**
 * Router-style gate in front of every page: until an admin password exists the
 * only thing rendered is the create-password screen; after that, a login
 * screen; only a live session sees the app. The session rides an HttpOnly
 * cookie, so the client never touches a credential after the form submits.
 */

type GateState = "loading" | "setup" | "login" | "authed";

const PASSWORD_MIN = 8;

function fieldStyle(): React.CSSProperties {
  return {
    background: phosphor.well,
    border: `1px solid ${phosphor.line}`,
    color: phosphor.text,
  };
}

function Frame({ heading, sub, children }: { heading: string; sub: string; children: React.ReactNode }) {
  return (
    <main className="flex min-h-screen items-center justify-center px-4">
      <div
        className="w-full max-w-sm rounded-md p-6 shadow-[0_20px_60px_rgba(0,0,0,0.5)]"
        style={{ background: phosphor.panel, border: `1px solid ${phosphor.line}` }}
      >
        <p
          className="font-[family-name:var(--font-chakra)] text-[11px] tracking-[0.35em]"
          style={{ color: phosphor.accent }}
        >
          USAGE MONITOR
        </p>
        <h1
          className="mt-1 font-[family-name:var(--font-chakra)] text-xl tracking-[0.12em]"
          style={{ color: phosphor.glow }}
        >
          {heading}
        </h1>
        <p className="mt-2 text-xs leading-relaxed" style={{ color: phosphor.dim }}>
          {sub}
        </p>
        {children}
      </div>
    </main>
  );
}

export function AuthGate({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<GateState>("loading");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const errorId = useId();

  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/api/auth/status", { cache: "no-store" });
      const body = (await res.json()) as { setup?: boolean; authed?: boolean; error?: string };
      if (!res.ok) {
        // A damaged password file keeps setup closed; say how to recover.
        setState("login");
        setError(body.error || `Server error (${res.status}).`);
        return;
      }
      setState(body.authed ? "authed" : body.setup ? "login" : "setup");
    } catch {
      setState("login");
      setError("Cannot reach the server.");
    }
  }, []);

  useEffect(() => {
    // Deferred a tick so the fetch's setState lands outside the effect body.
    const kick = window.setTimeout(() => void refresh(), 0);
    return () => window.clearTimeout(kick);
  }, [refresh]);

  const submit = useCallback(
    async (mode: "setup" | "login") => {
      setError("");
      if (password.length < PASSWORD_MIN) {
        setError(`At least ${PASSWORD_MIN} characters.`);
        return;
      }
      if (mode === "setup" && password !== confirm) {
        setError("Passwords do not match.");
        return;
      }
      if (mode === "setup" && !code.trim()) {
        setError("Enter the setup code from the server's terminal.");
        return;
      }
      setBusy(true);
      try {
        const res = await fetch(`/api/auth/${mode}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(mode === "setup" ? { password, code } : { password }),
        });
        if (res.ok) {
          setPassword("");
          setConfirm("");
          setCode("");
          await refresh();
        } else {
          const body = (await res.json().catch(() => null)) as { error?: string } | null;
          setError(body?.error || `Request failed (${res.status}).`);
          if (res.status === 403) await refresh();
        }
      } catch {
        setError("Cannot reach the server.");
      } finally {
        setBusy(false);
      }
    },
    [code, confirm, password, refresh],
  );

  if (state === "authed") return <>{children}</>;

  if (state === "loading") {
    return (
      <main className="flex min-h-screen items-center justify-center">
        <p className="text-[11px] tracking-[0.3em]" style={{ color: phosphor.dim }}>
          CHECKING SESSION…
        </p>
      </main>
    );
  }

  const isSetup = state === "setup";
  const invalid = Boolean(error);
  const describedBy = invalid ? errorId : undefined;

  return (
    <Frame
      heading={isSetup ? "CREATE ADMIN PASSWORD" : "SIGN IN"}
      sub={
        isSetup
          ? `First run: enter the setup code printed in the server's terminal (Docker: docker compose logs), then pick the admin password for this monitor (${PASSWORD_MIN}+ characters). The code proves you started the server; the password is stored hashed on it.`
          : "Enter the admin password to open the dashboard."
      }
    >
      <form
        className="mt-5 space-y-3"
        onSubmit={(event) => {
          event.preventDefault();
          void submit(isSetup ? "setup" : "login");
        }}
      >
        {isSetup && (
          <div>
            <label className="sr-only" htmlFor="auth-code">
              Setup code
            </label>
            <input
              id="auth-code"
              type="text"
              autoFocus
              autoComplete="one-time-code"
              autoCapitalize="characters"
              spellCheck={false}
              placeholder="SETUP CODE (ABCD-EFGH)"
              aria-label="Setup code from the server terminal"
              aria-invalid={invalid || undefined}
              aria-describedby={describedBy}
              value={code}
              onChange={(event) => setCode(event.target.value)}
              className="w-full rounded-sm px-3 py-2 font-mono text-sm tracking-widest outline-none focus:ring-1 focus:ring-[#36ff9a]"
              style={fieldStyle()}
            />
          </div>
        )}
        <div>
          <label className="sr-only" htmlFor="auth-password">
            {isSetup ? "New password" : "Password"}
          </label>
          <input
            id="auth-password"
            type="password"
            autoFocus={!isSetup}
            autoComplete={isSetup ? "new-password" : "current-password"}
            placeholder="PASSWORD"
            aria-label={isSetup ? "New password" : "Password"}
            aria-invalid={invalid || undefined}
            aria-describedby={describedBy}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            className="w-full rounded-sm px-3 py-2 font-mono text-sm tracking-widest outline-none focus:ring-1 focus:ring-[#36ff9a]"
            style={fieldStyle()}
          />
        </div>
        {isSetup && (
          <div>
            <label className="sr-only" htmlFor="auth-confirm">
              Confirm password
            </label>
            <input
              id="auth-confirm"
              type="password"
              autoComplete="new-password"
              placeholder="CONFIRM PASSWORD"
              aria-label="Confirm password"
              aria-invalid={invalid || undefined}
              aria-describedby={describedBy}
              value={confirm}
              onChange={(event) => setConfirm(event.target.value)}
              className="w-full rounded-sm px-3 py-2 font-mono text-sm tracking-widest outline-none focus:ring-1 focus:ring-[#36ff9a]"
              style={fieldStyle()}
            />
          </div>
        )}
        {error && (
          <p id={errorId} role="alert" className="text-xs" style={{ color: phosphor.crit }}>
            {error}
          </p>
        )}
        <button
          type="submit"
          disabled={busy}
          className="w-full rounded-sm px-3 py-2 font-[family-name:var(--font-chakra)] text-[12px] tracking-[0.25em] disabled:opacity-50"
          style={{
            color: phosphor.bg,
            background: phosphor.glow,
            border: `1px solid ${phosphor.glow}`,
          }}
        >
          {busy ? "WORKING…" : isSetup ? "SET PASSWORD" : "SIGN IN"}
        </button>
      </form>
    </Frame>
  );
}
