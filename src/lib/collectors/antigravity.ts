import { spawn } from "node:child_process";
import { lstatSync, mkdirSync, readdirSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { asArray, asRecord, cred, env, num } from "@/lib/collectors/http";
import type { AdapterResult, CollectorWindows } from "@/lib/collectors/types";

/**
 * Antigravity (Google AI Pro/Ultra) quota via the official `agy` CLI's own
 * `/usage` command: `agy -p /usage --output-format json` (tested with agy
 * 1.5.13). Opt-in with ANTIGRAVITY_USAGE=1. Google publishes no usage API;
 * the command is official but its JSON shape is not documented.
 *
 * This collector only spawns the CLI. It never reads the CLI's keyring or
 * ~/.gemini, never touches a token, and never calls a Google endpoint itself.
 *
 * Quota safety. `/usage` costs no model turn, but a different CLI build could
 * treat it as a prompt. A run is trusted only when it exits 0 and prints a
 * SUCCESS envelope for the `usage` command with zero turns and every token
 * counter present and zero. Any other outcome after the process launched
 * (timeout, crash, plain text, truncated or unfamiliar output) pauses the
 * collector until the opt-in is switched off or the server restarts, so a
 * misbehaving CLI can cost at most one turn per server start. A run that is
 * still in flight is never launched a second time, and every launched run
 * settles within the timeout plus two kill graces. A missing executable is
 * not a launch and only skips.
 */

const TIMEOUT_MS = 15_000;
const KILL_GRACE_MS = 2_000;
const CACHE_MS = 60_000;
const MAX_OUTPUT = 1024 * 1024;
export const AGY_ARGS = ["-p", "/usage", "--output-format", "json"] as const;
const TOKEN_KEYS = ["input_tokens", "output_tokens", "thinking_tokens", "cache_read_tokens", "total_tokens"];

/** What a launch produced. Raw stderr is drained and dropped, never kept. */
export type AgyRun = {
  stdout: string;
  code: number | null;
  signal: string | null;
  timedOut: boolean;
  overflow: boolean;
};

/** Thrown only when the executable could not be started at all (nothing ran). */
export class AgyNotStarted extends Error {
  /** "cwd": the scratch folder was unsafe, so no launch was attempted. */
  constructor(readonly reason: "spawn" | "cwd" = "spawn") {
    super(reason);
  }
}

export type AgyRunner = (bin: string) => Promise<AgyRun>;

export type AgyUsage = {
  /** The Gemini models pool. */
  gemini: CollectorWindows;
  /** The Claude and GPT models pool ("3p" in the CLI's bucket ids). */
  partner: CollectorWindows;
};

type Load =
  | { state: "ok"; usage: AgyUsage }
  | { state: "skip"; detail: string }
  | { state: "error"; detail: string };

// ---------------------------------------------------------------- executable

function isFile(p: string) {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
}

/**
 * The agy executable as an absolute path, or null. AGY_BIN (environment only)
 * must be absolute. Otherwise Windows prefers the per-user install, then the
 * absolute directories on PATH; nothing is resolved against the working
 * directory, so a stray agy in the repo is never picked up.
 */
export function resolveAgy(): string | null {
  const custom = env("AGY_BIN");
  if (custom) return path.isAbsolute(custom) && isFile(custom) ? custom : null;
  const win = process.platform === "win32";
  const local = env("LOCALAPPDATA");
  if (win && local) {
    const installed = path.join(local, "agy", "bin", "agy.exe");
    if (isFile(installed)) return installed;
  }
  const names = win ? ["agy.exe"] : ["agy"];
  for (const dir of (process.env.PATH ?? "").split(path.delimiter)) {
    if (!dir || !path.isAbsolute(dir)) continue;
    for (const name of names) {
      const candidate = path.join(dir, name);
      if (isFile(candidate)) return candidate;
    }
  }
  return null;
}

/** For the roster: hide the feeds on a host with no agy, even when opted in. */
export function agyAvailable(): boolean {
  return resolveAgy() !== null;
}

// ---------------------------------------------------------------- spawning

/** Only what a CLI needs to find its own login and runtime. No provider keys. */
const ENV_ALLOW = [
  "PATH", "PATHEXT", "SystemRoot", "SYSTEMROOT", "windir", "ComSpec", "SystemDrive",
  "HOME", "USERPROFILE", "HOMEDRIVE", "HOMEPATH", "APPDATA", "LOCALAPPDATA", "PROGRAMDATA",
  "USER", "USERNAME", "LOGNAME", "TEMP", "TMP", "TMPDIR",
  "XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_CACHE_HOME", "XDG_STATE_HOME", "XDG_RUNTIME_DIR",
  "DBUS_SESSION_BUS_ADDRESS", "LANG", "LC_ALL", "PREFIX",
];

export function agyEnv(source: Record<string, string | undefined> = process.env): Record<string, string> {
  const out: Record<string, string> = { NO_COLOR: "1" };
  for (const key of ENV_ALLOW) {
    const value = source[key];
    if (value !== undefined) out[key] = value;
  }
  return out;
}

/**
 * An empty scratch directory, so agy loads no project files and asks no trust
 * question. The name is predictable and the temp folder may be shared, so the
 * folder is used only if it is a real directory (not a link), is still empty
 * and, where the platform has owners, belongs to this user and is not writable
 * by anyone else. Null means it is not safe to launch from.
 */
export function agyCwd(root: string = tmpdir()): string | null {
  const dir = path.join(root, "usage-meter-agy");
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const st = lstatSync(dir);
    if (!st.isDirectory()) return null;
    if (typeof process.getuid === "function" && (st.uid !== process.getuid() || (st.mode & 0o022) !== 0)) return null;
    return readdirSync(dir).length === 0 ? dir : null;
  } catch {
    return null;
  }
}

type SpawnFn = typeof spawn;

export function runAgyWith(spawnFn: SpawnFn): AgyRunner {
  return (bin) =>
    new Promise((resolve, reject) => {
      const cwd = agyCwd();
      if (!cwd) {
        reject(new AgyNotStarted("cwd"));
        return;
      }
      let child: ReturnType<SpawnFn>;
      try {
        child = spawnFn(bin, [...AGY_ARGS], {
          cwd,
          // Next types NODE_ENV as required; the child deliberately gets only the allowlist.
          env: agyEnv() as unknown as NodeJS.ProcessEnv,
          // stdin closed: a CLI waiting for piped input must not hang the run.
          stdio: ["ignore", "pipe", "pipe"],
          shell: false,
          windowsHide: true,
        });
      } catch {
        reject(new AgyNotStarted());
        return;
      }
      const chunks: Buffer[] = [];
      let size = 0;
      let overflow = false;
      let timedOut = false;
      let started = false;
      let settled = false;
      let stopping = false;
      let escalation: ReturnType<typeof setTimeout> | undefined;
      const finish = (code: number | null, signal: string | null) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        clearTimeout(escalation);
        resolve({ stdout: Buffer.concat(chunks).toString("utf8"), code, signal, timedOut, overflow });
      };
      const kill = (signal: NodeJS.Signals) => {
        try {
          child.kill(signal);
        } catch {
          // Already gone, or not ours to signal; the deadline below still settles the run.
        }
      };
      // Stops the child, then makes sure the run settles even if "close" never
      // comes: a helper process that inherited the pipes keeps them open after
      // agy itself is gone, and a run that never settles could never be paused.
      const stop = (first: NodeJS.Signals) => {
        if (stopping || settled) return;
        stopping = true;
        clearTimeout(timer);
        kill(first);
        escalation = setTimeout(() => {
          kill("SIGKILL");
          escalation = setTimeout(() => {
            child.stdout?.destroy();
            child.stderr?.destroy();
            finish(null, null);
          }, KILL_GRACE_MS);
        }, KILL_GRACE_MS);
      };
      child.stdout?.on("data", (chunk: Buffer) => {
        size += chunk.length;
        if (size > MAX_OUTPUT) {
          overflow = true;
          stop("SIGKILL");
          return;
        }
        chunks.push(chunk);
      });
      child.stderr?.resume();
      child.once("spawn", () => {
        started = true;
      });
      const timer = setTimeout(() => {
        timedOut = true;
        stop("SIGTERM");
      }, TIMEOUT_MS);
      child.on("error", () => {
        // Before "spawn" nothing ran. Afterwards (a failed kill, say) the run
        // is still judged by how it ends, so the error itself is ignored.
        if (settled || started) return;
        settled = true;
        clearTimeout(timer);
        clearTimeout(escalation);
        reject(new AgyNotStarted());
      });
      // "close" waits for the process to exit and its pipes to drain, so a
      // stopped run normally stays in flight (and shared) until it is really gone.
      child.once("close", (code: number | null, signal: NodeJS.Signals | null) => finish(code, signal));
    });
}

let runner: AgyRunner = runAgyWith(spawn);
let resolver: () => string | null = resolveAgy;
/** The last clean reading and when its run was launched. */
let cached: { at: number; result: Load } | null = null;
/** The run in progress. Never replaced while it is unsettled, however old it is. */
let inFlight: Promise<Load> | null = null;
let paused: string | null = null;

/** Tests only: swap the runner and resolver, and clear the cache and pause. */
export function setAgyForTests(opts?: { runner?: AgyRunner; resolve?: () => string | null }) {
  runner = opts?.runner ?? runAgyWith(spawn);
  resolver = opts?.resolve ?? resolveAgy;
  cached = null;
  inFlight = null;
  paused = null;
}

// ---------------------------------------------------------------- trust

function parseEnvelope(stdout: string): Record<string, unknown> | null {
  const text = stdout.trim();
  if (!text.startsWith("{")) return null;
  try {
    return asRecord(JSON.parse(text));
  } catch {
    return null;
  }
}

/** True when the run spent a model turn or tokens, which /usage never should. */
export function spentQuota(envelope: Record<string, unknown>): boolean {
  if ((num(envelope.num_turns) ?? 0) > 0) return true;
  const usage = asRecord(envelope.usage);
  return usage ? Object.values(usage).some((v) => (num(v) ?? 0) > 0) : false;
}

/**
 * An explicit zero: the number 0, or a string that spells it (protobuf JSON
 * prints 64-bit counters as strings). An empty string, null or a missing field
 * is not a zero, although Number() would read the first as one.
 */
function isZero(value: unknown): boolean {
  if (typeof value === "number") return value === 0;
  return typeof value === "string" && /^\s*0+(\.0+)?\s*$/.test(value);
}

/** A finished /usage command with explicit zero turns and zero tokens. */
export function isTrustedEnvelope(envelope: Record<string, unknown>): boolean {
  if (typeof envelope.status !== "string" || envelope.status.toUpperCase() !== "SUCCESS") return false;
  if (asRecord(envelope.command)?.name !== "usage") return false;
  if (!isZero(envelope.num_turns)) return false;
  const usage = asRecord(envelope.usage);
  // Any other positive counter (a future prompt_tokens, say) is still spend.
  return usage !== null && TOKEN_KEYS.every((k) => isZero(usage[k])) && !spentQuota(envelope);
}

const PAUSE_TAIL = "Antigravity collection is paused; switch ANTIGRAVITY_USAGE off and on again, or restart the server, to retry.";

/** Fixed text for each way a launched run can go wrong. Nothing from the CLI's own output. */
function distrust(run: AgyRun, envelope: Record<string, unknown> | null): string {
  if (envelope && spentQuota(envelope)) return `agy spent a model turn on /usage. ${PAUSE_TAIL}`;
  if (run.timedOut) return `agy /usage did not finish within ${TIMEOUT_MS / 1000}s. ${PAUSE_TAIL}`;
  if (run.overflow) return `agy /usage printed more than 1 MiB. ${PAUSE_TAIL}`;
  if (run.code !== 0) {
    const how = run.signal ? `was stopped (${run.signal})` : `exited with code ${run.code}`;
    return `agy /usage ${how}; is the CLI signed in? ${PAUSE_TAIL}`;
  }
  if (!envelope) return `agy /usage did not print a JSON result; is the CLI signed in? ${PAUSE_TAIL}`;
  return `agy /usage returned an unfamiliar result (not a zero-cost usage command). ${PAUSE_TAIL}`;
}

// ---------------------------------------------------------------- parsing

type Pool = keyof AgyUsage;
type Slot = "hour" | "week";

/** The pool-wide buckets. Model-scoped ones (Argon and any future model cap) never match. */
const CANONICAL: Record<string, [Pool, Slot]> = {
  "gemini-5h": ["gemini", "hour"],
  "gemini-weekly": ["gemini", "week"],
  "3p-5h": ["partner", "hour"],
  "3p-weekly": ["partner", "week"],
};
const GROUP_NAMES: Record<string, Pool> = { "gemini models": "gemini", "claude and gpt models": "partner" };
const WINDOWS: Record<string, Slot> = { "5h": "hour", weekly: "week" };

type Reading = { used: number; resetAt: number };

/** RFC 3339, the only spelling protobuf JSON uses; Date.parse alone would also accept "5". */
const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

/**
 * One bucket's reading, or null when it cannot be trusted. A missing fraction
 * means nothing is left (protobuf JSON drops zero values); a present but
 * malformed or out-of-range fraction (an empty string included) is rejected
 * rather than shown as full. A bucket without a valid reset time is dropped,
 * so no countdown is invented; an unset timestamp (the epoch or earlier) is
 * not a reset time.
 */
function reading(bucket: Record<string, unknown>): Reading | null {
  const key = "remaining_fraction" in bucket ? "remaining_fraction" : "remainingFraction";
  let remaining = 0;
  if (key in bucket) {
    const raw = bucket[key];
    const n = typeof raw === "string" && raw.trim() === "" ? null : num(raw);
    if (n === null || n < 0 || n > 1) return null;
    remaining = n;
  }
  const rawReset = bucket.reset_time ?? bucket.resetTime;
  const resetAt = typeof rawReset === "string" && ISO_TIME.test(rawReset.trim()) ? Date.parse(rawReset.trim()) : NaN;
  if (!Number.isFinite(resetAt) || resetAt <= 0) return null;
  return { used: (1 - remaining) * 100, resetAt };
}

/**
 * Reads `command.data.groups[].buckets[]`. The four known pool bucket ids win
 * wherever they appear; only if one is missing does a bucket in the exactly
 * named pool group with a 5h/weekly window stand in. A pool id that is present
 * but unreadable leaves its slot empty: its neighbours are then other limits,
 * not the pool. Null when the shape is gone.
 */
export function parseAgyUsage(envelope: unknown): AgyUsage | null {
  const data = asRecord(asRecord(asRecord(envelope)?.command)?.data);
  if (!data || !Array.isArray(data.groups)) return null;
  const canonical: AgyUsage = { gemini: {}, partner: {} };
  const fallback: AgyUsage = { gemini: {}, partner: {} };
  const claimed = new Set<string>();
  for (const rawGroup of asArray(data.groups)) {
    const group = asRecord(rawGroup);
    if (!group) continue;
    const groupPool = GROUP_NAMES[typeof group.name === "string" ? group.name.trim().toLowerCase() : ""];
    for (const rawBucket of asArray(group.buckets)) {
      const bucket = asRecord(rawBucket);
      if (!bucket) continue;
      const id = typeof bucket.id === "string" ? bucket.id.trim().toLowerCase() : "";
      const known = CANONICAL[id];
      const slot = WINDOWS[typeof bucket.window === "string" ? bucket.window.trim().toLowerCase() : ""];
      const target = known ? canonical : groupPool && slot && !id.includes("argon") ? fallback : null;
      const [pool, key] = known ?? [groupPool, slot];
      if (!target || !pool || !key) continue;
      if (known) claimed.add(`${pool}:${key}`);
      if (target[pool][key]) continue;
      const r = reading(bucket);
      if (!r) continue;
      target[pool][key] = key === "hour" ? { ...r, code: "5H" } : r;
    }
  }
  for (const pool of ["gemini", "partner"] as const) {
    for (const key of ["hour", "week"] as const) {
      if (!canonical[pool][key] && !claimed.has(`${pool}:${key}`)) canonical[pool][key] = fallback[pool][key];
      if (!canonical[pool][key]) delete canonical[pool][key];
    }
  }
  return canonical;
}

// ---------------------------------------------------------------- loading

async function load(): Promise<Load> {
  const bin = resolver();
  if (!bin) {
    return {
      state: "skip",
      detail: "agy CLI not found on this host. Install and sign in to agy here, or set AGY_BIN to the absolute path of agy(.exe).",
    };
  }
  let run: AgyRun;
  try {
    run = await runner(bin);
  } catch (err) {
    if (err instanceof AgyNotStarted) {
      return {
        state: "skip",
        detail:
          err.reason === "cwd"
            ? "agy was not run: its scratch folder (usage-meter-agy in the temp directory) is not empty or not private to this server."
            : "agy could not be started on this host.",
      };
    }
    paused = `agy /usage failed unexpectedly. ${PAUSE_TAIL}`;
    return { state: "error", detail: paused };
  }
  const envelope = parseEnvelope(run.stdout);
  const clean = !run.timedOut && !run.overflow && run.code === 0 && envelope !== null;
  if (!clean || !isTrustedEnvelope(envelope)) {
    paused = distrust(run, envelope);
    return { state: "error", detail: paused };
  }
  const usage = parseAgyUsage(envelope);
  if (!usage) return { state: "error", detail: "agy /usage output format changed (no command.data.groups)." };
  return { state: "ok", usage };
}

/** One CLI run shared by both feeds, at most once a minute. Consent is checked before the cache. */
async function loadShared(): Promise<Load> {
  if ((await cred("ANTIGRAVITY_USAGE")) !== "1") {
    // Opting out clears both the cached reading and any pause.
    cached = null;
    paused = null;
    return {
      state: "skip",
      detail: "Opt in with ANTIGRAVITY_USAGE=1 to run the local agy CLI's /usage command (undocumented output).",
    };
  }
  if (paused) return { state: "error", detail: paused };
  // A run still in flight is shared however long it has been going: launching
  // a second one beside a run of unknown outcome is exactly what the pause is for.
  if (inFlight) return inFlight;
  const now = Date.now();
  if (cached && now - cached.at < CACHE_MS) return cached.result;
  const run: Promise<Load> = load()
    .then((result) => {
      if (result.state === "ok") cached = { at: now, result };
      return result;
    })
    .finally(() => {
      if (inFlight === run) inFlight = null;
    });
  inFlight = run;
  return run;
}

function pct(w?: { used: number }) {
  return w ? `${Math.round(w.used)}%` : "—";
}

async function collectPool(pool: Pool, feedId: string): Promise<AdapterResult> {
  const result = await loadShared();
  if (result.state === "skip") return { status: { state: "skipped", detail: result.detail } };
  if (result.state === "error") return { status: { state: "error", detail: result.detail } };
  const windows = result.usage[pool];
  if (!windows.hour && !windows.week) {
    return { status: { state: "error", detail: "agy /usage had no 5-hour or weekly limit for this pool." } };
  }
  return {
    feedId,
    windows,
    status: { state: "ok", detail: `5h ${pct(windows.hour)} · week ${pct(windows.week)}` },
  };
}

export function collectAntigravity(): Promise<AdapterResult> {
  return collectPool("gemini", "antigravity");
}

export function collectAntigravityPartner(): Promise<AdapterResult> {
  return collectPool("partner", "antigravity-3p");
}
