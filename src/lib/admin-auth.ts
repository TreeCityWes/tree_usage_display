import { createHash, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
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

async function readPasswordRecord(): Promise<PasswordRecord | null> {
  try {
    const raw = await readFile(authFile(), "utf8");
    const parsed = JSON.parse(raw) as PasswordRecord;
    if (parsed?.version !== 1 || typeof parsed.salt !== "string" || typeof parsed.hash !== "string") {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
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
  const hash = scryptSync(password, salt, SCRYPT.keylen, { ...SCRYPT, maxmem: SCRYPT_MAXMEM });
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
  const actual = scryptSync(password, Buffer.from(record.salt, "hex"), expected.length, params);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

/**
 * TOFU claim, single-flight: two concurrent first-run submissions must not
 * both pass a hasPassword() check and race the write — the chain serializes
 * check-and-set, so exactly one caller wins and the loser is told so.
 */
let claimChain: Promise<unknown> = Promise.resolve();

export function claimPassword(password: string): Promise<boolean> {
  const attempt = claimChain.then(
    async () => {
      if (await hasPassword()) return false;
      await setPassword(password);
      return true;
    },
    async () => {
      if (await hasPassword()) return false;
      await setPassword(password);
      return true;
    },
  );
  claimChain = attempt.then(
    () => undefined,
    () => undefined,
  );
  return attempt;
}

// ---------------------------------------------------------------------------
// Sessions — keyed by sha256(id) so a heap dump never contains a usable cookie.

const sessions = new Map<string, { expiresAt: number }>();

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

export function createSession(): string {
  const id = randomBytes(32).toString("base64url");
  sessions.set(sessionKey(id), { expiresAt: Date.now() + SESSION_TTL_MS });
  return id;
}

/** Valid session? Sliding expiry: every authenticated hit renews the 7 days. */
export function sessionValid(request: Request): boolean {
  const id = cookieValue(request, SESSION_COOKIE);
  if (!id) return false;
  const key = sessionKey(id);
  const session = sessions.get(key);
  if (!session) return false;
  if (session.expiresAt <= Date.now()) {
    sessions.delete(key);
    return false;
  }
  session.expiresAt = Date.now() + SESSION_TTL_MS;
  return true;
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
  if (process.env.TRUST_PROXY) {
    return request.headers.get("x-forwarded-proto") === "https";
  }
  return false;
}

export function sessionCookieHeader(request: Request, id: string): string {
  const secure = wantsSecure(request) ? "; Secure" : "";
  return `${SESSION_COOKIE}=${id}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}${secure}`;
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
  if (process.env.TRUST_PROXY) {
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

export function clearLoginFailures(ip: string): void {
  loginFailures.delete(ip);
}

// ---------------------------------------------------------------------------
// Guards

function unauthorized(): Response {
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
 * token) exactly like the old mutationGuard did. Without it, an instance that
 * has not finished first-run setup refuses mutations outright — an open API
 * next to a locked page would make the setup screen theater.
 */
export async function adminGuard(request: Request): Promise<Response | null> {
  if (sessionValid(request)) return null;
  const machine = process.env.QUOTA_TOKEN;
  if (machine) return tokenMatches(request, machine) ? null : unauthorized();
  if (!(await hasPassword())) return setupRequired();
  return unauthorized();
}

/**
 * Read-level access: a browser session, else the existing DEVICE_TOKEN
 * semantics (open when unset — the ESP32 depends on that default).
 */
export function readSessionGuard(request: Request): Response | null {
  if (sessionValid(request)) return null;
  return readGuard(request);
}
