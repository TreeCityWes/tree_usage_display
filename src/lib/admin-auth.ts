import { createHash, randomBytes, randomInt, scrypt, timingSafeEqual } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { NextResponse } from "next/server";
import { readGuard, tokenMatches } from "@/lib/auth";

/**
 * Router-style admin auth: a single admin password, hashed with scrypt into a
 * gitignored data file, exchanged at login for an HttpOnly session cookie.
 *
 * Sessions and the login rate limiter are in-memory on purpose — a restart logs
 * everyone out, which is the right failure mode for a box this small. Route
 * handlers share one module graph (see store.ts), so module-level Maps hold.
 * The stateless proxy.ts cannot host them; that layer only does host/origin
 * checks and headers.
 */

export const SESSION_COOKIE = "monitor_session";
export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 256;
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
// 2^15 doubles the pre-bump work factor while keeping a login well under a
// second on small boxes. Params are stored per-hash, so records written with
// the old N=16384 keep verifying. scrypt needs 128*N*r bytes; the explicit
// maxmem keeps Node from rejecting the larger N.
const SCRYPT = { N: 32768, r: 8, p: 1, keylen: 64 };
const SCRYPT_MAXMEM = 128 * 1024 * 1024;

const FREE_ATTEMPTS = 5;
const BASE_LOCK_MS = 30_000;
const MAX_LOCK_MS = 15 * 60_000;

type PasswordRecord = {
  version: 1;
  scrypt: typeof SCRYPT;
  salt: string;
  hash: string;
  createdAt: number;
};

function dataDir(): string {
  return process.env.STORE_DIR || path.join(process.cwd(), "data");
}

function authFile(): string {
  return path.join(dataDir(), "auth.json");
}

const scryptAsync = promisify(scrypt) as (
  password: string,
  salt: Buffer,
  keylen: number,
  options: typeof SCRYPT & { maxmem: number },
) => Promise<Buffer>;

/**
 * The password file exists but cannot be trusted (unreadable, truncated,
 * hand-edited). This must never read as "no password yet": that would reopen
 * first-run setup to whoever reaches the server next.
 */
export class AuthStoreError extends Error {
  constructor() {
    super(
      "The admin password file (data/auth.json) is unreadable or damaged. Stop the server, " +
        "restore or delete that file, then start it again to choose a new password.",
    );
    this.name = "AuthStoreError";
  }
}

async function readPasswordRecord(): Promise<PasswordRecord | null> {
  let raw: string;
  try {
    raw = await readFile(authFile(), "utf8");
  } catch (error) {
    // Only a genuinely absent file means "first run".
    if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return null;
    throw new AuthStoreError();
  }
  let parsed: PasswordRecord;
  try {
    parsed = JSON.parse(raw) as PasswordRecord;
  } catch {
    throw new AuthStoreError();
  }
  if (parsed?.version !== 1 || typeof parsed.salt !== "string" || typeof parsed.hash !== "string") {
    throw new AuthStoreError();
  }
  return parsed;
}

export function authStoreErrorResponse(): Response {
  return NextResponse.json({ error: new AuthStoreError().message, authStore: true }, { status: 500 });
}

export async function hasPassword(): Promise<boolean> {
  return (await readPasswordRecord()) !== null;
}

export function validPasswordShape(password: unknown): password is string {
  return (
    typeof password === "string" &&
    password.length >= PASSWORD_MIN &&
    password.length <= PASSWORD_MAX
  );
}

export async function setPassword(password: string): Promise<void> {
  const salt = randomBytes(16);
  // Async scrypt: the sync form would freeze every other request (including
  // the display's polls) for the whole key derivation.
  const hash = await scryptAsync(password, salt, SCRYPT.keylen, { ...SCRYPT, maxmem: SCRYPT_MAXMEM });
  const record: PasswordRecord = {
    version: 1,
    scrypt: SCRYPT,
    salt: salt.toString("hex"),
    hash: hash.toString("hex"),
    createdAt: Date.now(),
  };
  // Same atomic 0600 write pattern as secrets.ts: tmp file, then rename.
  const file = authFile();
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  await writeFile(tmp, JSON.stringify(record, null, 2), { mode: 0o600 });
  await rename(tmp, file);
}

export async function verifyPassword(password: string): Promise<boolean> {
  const record = await readPasswordRecord();
  if (!record) return false;
  // Verify with the params the record was written under (older files carry
  // N=16384), so a work-factor bump never invalidates an existing password.
  const params = { ...(record.scrypt ?? SCRYPT), maxmem: SCRYPT_MAXMEM };
  const expected = Buffer.from(record.hash, "hex");
  const actual = await scryptAsync(password, Buffer.from(record.salt, "hex"), expected.length, params);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

/** Password writes run one at a time, so a check and the write it allows are never interleaved with another. */
let passwordChain: Promise<unknown> = Promise.resolve();

function serialized<T>(work: () => Promise<T>): Promise<T> {
  const attempt = passwordChain.then(work, work);
  passwordChain = attempt.then(
    () => undefined,
    () => undefined,
  );
  return attempt;
}

/**
 * TOFU claim, single-flight: two concurrent first-run submissions must not
 * both pass a hasPassword() check and race the write. Exactly one caller wins
 * and the loser is told so.
 */
export function claimPassword(password: string): Promise<boolean> {
  return serialized(async () => {
    if (await hasPassword()) return false;
    await setPassword(password);
    return true;
  });
}

/**
 * Replaces the password if `current` is right, then ends every session. The
 * caller starts a new one for the browser that asked. Of two concurrent changes
 * made with the same current password, only the first succeeds.
 */
export function changePassword(current: string, next: string): Promise<boolean> {
  return serialized(async () => {
    if (!(await verifyPassword(current))) return false;
    await setPassword(next);
    destroyAllSessions();
    return true;
  });
}

// ---------------------------------------------------------------------------
// First-run setup code. The server listens on the whole LAN, so "whoever opens
// the page first" is not good enough: the claim also needs a one-time code that
// only the person who started the server can see (it is printed to the server
// log). Kept on globalThis because instrumentation.ts, which prints it at
// startup, may be bundled apart from the route handlers that check it.

const SETUP_CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ"; // no 0/O/1/I/L
const SETUP_CODE_KEY = Symbol.for("usage-monitor.setup-code");
type SetupCodeHolder = { code: string; announced: boolean };

function setupCodeHolder(): SetupCodeHolder {
  const g = globalThis as typeof globalThis & { [SETUP_CODE_KEY]?: SetupCodeHolder };
  if (!g[SETUP_CODE_KEY]) {
    let code = "";
    for (let i = 0; i < 8; i++) code += SETUP_CODE_ALPHABET[randomInt(SETUP_CODE_ALPHABET.length)];
    g[SETUP_CODE_KEY] = { code, announced: false };
  }
  return g[SETUP_CODE_KEY]!;
}

/** The current one-time code, formatted the way the log shows it (ABCD-EFGH). */
export function setupCode(): string {
  const { code } = setupCodeHolder();
  return `${code.slice(0, 4)}-${code.slice(4)}`;
}

/** Print the code once per server process, and only while setup is still open. */
export async function announceSetupCode(): Promise<void> {
  const holder = setupCodeHolder();
  if (holder.announced) return;
  try {
    if (await hasPassword()) return;
  } catch {
    return; // a damaged auth file is reported by the routes, not the banner
  }
  holder.announced = true;
  const line = "=".repeat(60);
  console.log(
    `\n${line}\n  FIRST-RUN SETUP CODE: ${setupCode()}\n` +
      "  Enter it on the web page with your new admin password.\n" +
      `  It is valid until the password is set or the server restarts.\n${line}\n`,
  );
}

export function setupCodeMatches(input: unknown): boolean {
  if (typeof input !== "string") return false;
  const normalized = input.toUpperCase().replace(/[^0-9A-Z]/g, "");
  const digest = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(digest(normalized), digest(setupCodeHolder().code));
}

// ---------------------------------------------------------------------------
// Sessions — keyed by sha256(id) so a heap dump never contains a usable cookie.

type Session = {
  expiresAt: number;
  /** "Stay signed in": the cookie outlives the browser window. */
  persistent: boolean;
};
const sessions = new Map<string, Session>();
/** Goes up whenever every session is ended; see sessionEpoch. */
let epoch = 0;

function sessionKey(id: string): string {
  return createHash("sha256").update(id).digest("hex");
}

function cookieValue(request: Request, name: string): string | null {
  const header = request.headers.get("cookie");
  if (!header) return null;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq < 0) continue;
    if (part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim();
  }
  return null;
}

export function createSession(persistent = true): string {
  const id = randomBytes(32).toString("base64url");
  sessions.set(sessionKey(id), { expiresAt: Date.now() + SESSION_TTL_MS, persistent });
  return id;
}

/** The live session behind this request's cookie, with its 7 days renewed. */
function liveSession(request: Request): { id: string; session: Session } | null {
  const id = cookieValue(request, SESSION_COOKIE);
  if (!id) return null;
  const key = sessionKey(id);
  const session = sessions.get(key);
  if (!session) return null;
  if (session.expiresAt <= Date.now()) {
    sessions.delete(key);
    return null;
  }
  session.expiresAt = Date.now() + SESSION_TTL_MS;
  return { id, session };
}

/** Valid session? Sliding expiry: every authenticated hit renews the 7 days. */
export function sessionValid(request: Request): boolean {
  return liveSession(request) !== null;
}

/** Whether this browser asked to stay signed in; null without a live session. */
export function sessionPersistence(request: Request): boolean | null {
  return liveSession(request)?.session.persistent ?? null;
}

/**
 * The same cookie with a fresh Max-Age, so "stay signed in" slides in the
 * browser as it does here. Null for a browser-session cookie (it has no
 * Max-Age, and must not gain one) and without a live session.
 */
export function renewedCookieHeader(request: Request): string | null {
  const live = liveSession(request);
  return live?.session.persistent ? sessionCookieHeader(request, live.id, true) : null;
}

/** Sign out everywhere. */
export function destroyAllSessions(): void {
  sessions.clear();
  epoch += 1;
}

/**
 * Read it before checking a password and again after: if it moved, everything
 * was signed out in between, and the old password must not start a session.
 */
export function sessionEpoch(): number {
  return epoch;
}

export function destroySession(request: Request): void {
  const id = cookieValue(request, SESSION_COOKIE);
  if (id) sessions.delete(sessionKey(id));
}

function wantsSecure(request: Request): boolean {
  // Direct HTTPS (TLS terminated on this process) — the request URL scheme
  // cannot be spoofed by a client header.
  try {
    if (new URL(request.url).protocol === "https:") return true;
  } catch {
    // ignore malformed URL
  }
  // Behind a reverse proxy: only trust X-Forwarded-Proto when TRUST_PROXY is
  // set, matching clientIp — otherwise an attacker on plain HTTP can forge
  // the header and force a Secure cookie that their own browser then drops.
  if (process.env.TRUST_PROXY === "1") {
    return request.headers.get("x-forwarded-proto") === "https";
  }
  return false;
}

/** Without `persistent` there is no Max-Age, so the browser drops the cookie when it closes. */
export function sessionCookieHeader(request: Request, id: string, persistent = true): string {
  const secure = wantsSecure(request) ? "; Secure" : "";
  const maxAge = persistent ? `; Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}` : "";
  return `${SESSION_COOKIE}=${id}; Path=/; HttpOnly; SameSite=Strict${maxAge}${secure}`;
}

export function clearedCookieHeader(request: Request): string {
  const secure = wantsSecure(request) ? "; Secure" : "";
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${secure}`;
}

// ---------------------------------------------------------------------------
// Login rate limiting — per-IP, 5 free failures, then 30s doubling, 15min cap.

const loginFailures = new Map<string, { failures: number; lockedUntil: number }>();

export function clientIp(request: Request): string {
  // Only believe x-forwarded-for when a reverse proxy is declared: exposed
  // directly, the header is attacker-controlled and a forged value per request
  // would hand out a fresh rate-limit bucket every try. Without a proxy every
  // client shares one bucket — a brief lockout for the household beats an
  // unthrottled brute force.
  if (process.env.TRUST_PROXY === "1") {
    const forwarded = request.headers.get("x-forwarded-for");
    if (forwarded) {
      const first = forwarded.split(",")[0]?.trim();
      if (first) return first;
    }
  }
  return "local";
}

/** Milliseconds until this IP may try again; 0 when a login attempt is allowed. */
export function loginBlockedMs(ip: string): number {
  const entry = loginFailures.get(ip);
  if (!entry) return 0;
  return Math.max(0, entry.lockedUntil - Date.now());
}

export function recordLoginFailure(ip: string): void {
  // The map only grows on failures; sweep expired entries so a scanner cannot
  // balloon it forever.
  if (loginFailures.size > 5000) {
    const now = Date.now();
    for (const [key, entry] of loginFailures) {
      if (entry.lockedUntil <= now && entry.failures <= FREE_ATTEMPTS) loginFailures.delete(key);
    }
  }
  const entry = loginFailures.get(ip) ?? { failures: 0, lockedUntil: 0 };
  entry.failures += 1;
  if (entry.failures > FREE_ATTEMPTS) {
    const exponent = entry.failures - FREE_ATTEMPTS - 1;
    entry.lockedUntil =
      Date.now() + Math.min(BASE_LOCK_MS * 2 ** Math.min(exponent, 10), MAX_LOCK_MS);
  }
  loginFailures.set(ip, entry);
}

/**
 * Reserve one attempt synchronously, before any await. Counting only after the
 * password check let a burst of parallel guesses all pass the lockout check;
 * charging up front closes that window. A successful login clears the count.
 */
export function beginLoginAttempt(ip: string): number {
  const blocked = loginBlockedMs(ip);
  if (blocked > 0) return blocked;
  recordLoginFailure(ip);
  return 0;
}

/** The 429 every password route answers while the client is locked out. */
export function lockedOutResponse(blockedMs: number): Response {
  const retryAfterSeconds = Math.ceil(blockedMs / 1000);
  return NextResponse.json(
    { error: `Too many attempts — try again in ${retryAfterSeconds}s.`, retryAfterSeconds },
    { status: 429, headers: { "Retry-After": String(retryAfterSeconds) } },
  );
}

export function clearLoginFailures(ip: string): void {
  loginFailures.delete(ip);
}

// ---------------------------------------------------------------------------
// Guards

export function unauthorized(): Response {
  return NextResponse.json({ error: "Authentication required." }, { status: 401 });
}

function setupRequired(): Response {
  return NextResponse.json(
    { error: "No admin password set — create one from the web UI first.", setupRequired: true },
    { status: 403 },
  );
}

/**
 * Admin-level access: a browser session, or the QUOTA_TOKEN machine path.
 *
 * Precedence matters: when QUOTA_TOKEN is set the API answers 401 (bad/missing
 * token) for a failed token check. Without it, an instance that
 * has not finished setup accepts only an explicitly configured machine token.
 */
export async function adminGuard(request: Request): Promise<Response | null> {
  if (sessionValid(request)) return null;
  const machine = process.env.QUOTA_TOKEN;
  if (machine) return tokenMatches(request, machine) ? null : unauthorized();
  try {
    if (!(await hasPassword())) return setupRequired();
  } catch (error) {
    if (error instanceof AuthStoreError) return authStoreErrorResponse();
    throw error;
  }
  return unauthorized();
}

/**
 * Detailed readings always require a session or an explicit token.
 */
export function diagnosticGuard(request: Request): Response | null {
  if (sessionValid(request)) return null;
  for (const token of [process.env.DEVICE_TOKEN, process.env.QUOTA_TOKEN]) {
    if (token && tokenMatches(request, token)) return null;
  }
  return unauthorized();
}

export function readSessionGuard(request: Request): Response | null {
  if (sessionValid(request)) return null;
  return readGuard(request);
}
