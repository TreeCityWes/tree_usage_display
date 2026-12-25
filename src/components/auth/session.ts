/** The browser's side of the session: asking about it, and noticing when it ends. */

export type SessionStatus =
  | { kind: "signed-in" }
  | { kind: "signed-out" }
  /** No admin password exists yet. */
  | { kind: "setup" }
  /** The password file is damaged; `message` says how to recover. */
  | { kind: "damaged"; message: string }
  | { kind: "error"; message: string }
  | { kind: "offline" };

export async function fetchSession(): Promise<SessionStatus> {
  let res: Response;
  try {
    res = await fetch("/api/auth/status", { cache: "no-store", signal: AbortSignal.timeout(15_000) });
  } catch {
    return { kind: "offline" };
  }
  const body = (await res.json().catch(() => null)) as
    | { setup?: boolean; authed?: boolean; error?: string; authStore?: boolean }
    | null;
  if (!res.ok || !body) {
    const message = body?.error ?? `The server answered with status ${res.status}.`;
    return body?.authStore ? { kind: "damaged", message } : { kind: "error", message };
  }
  return { kind: body.authed ? "signed-in" : body.setup ? "signed-out" : "setup" };
}

export type AuthAnswer =
  | { ok: true }
  | { ok: false; kind: "locked"; seconds: number }
  | { ok: false; kind: "offline" }
  | { ok: false; kind: "damaged"; message: string }
  | { ok: false; kind: "refused"; status: number; message: string; field?: string };

/** A refusal, by what the form should do about it. */
export type AuthRefusal = Extract<AuthAnswer, { ok: false }>;

export async function postAuth(route: "login" | "setup" | "password" | "logout-all", body: object = {}): Promise<AuthAnswer> {
  let res: Response;
  try {
    res = await fetch(`/api/auth/${route}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    return { ok: false, kind: "offline" };
  }
  if (res.ok) return { ok: true };
  const answer = (await res.json().catch(() => null)) as
    | { error?: string; field?: string; authStore?: boolean; retryAfterSeconds?: number }
    | null;
  if (res.status === 429) return { ok: false, kind: "locked", seconds: answer?.retryAfterSeconds ?? 30 };
  const message = answer?.error ?? `The server answered with status ${res.status}.`;
  if (answer?.authStore) return { ok: false, kind: "damaged", message };
  return { ok: false, kind: "refused", status: res.status, message, field: answer?.field };
}

/** A 401 from the app's own API, other than from the sign-in routes themselves. */
export function isSessionRefusal(url: string, status: number, origin: string): boolean {
  if (status !== 401) return false;
  let at: URL;
  try {
    at = new URL(url, origin);
  } catch {
    return false;
  }
  return at.origin === origin && at.pathname.startsWith("/api/") && !at.pathname.startsWith("/api/auth/");
}

const refused = new Set<() => void>();
let watching = false;

/**
 * Calls back when any request the page makes is refused for want of a session.
 * Every page and hook here calls `fetch` directly, so the one place that sees
 * all of them is `fetch` itself: it is wrapped once, and answers pass through
 * untouched.
 */
export function onSessionRefused(callback: () => void): () => void {
  if (!watching) {
    watching = true;
    const original = window.fetch;
    window.fetch = async (...args) => {
      const res = await original.apply(window, args);
      if (isSessionRefusal(res.url, res.status, window.location.origin)) refused.forEach((cb) => cb());
      return res;
    };
  }
  refused.add(callback);
  return () => {
    refused.delete(callback);
  };
}
