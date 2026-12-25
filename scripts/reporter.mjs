#!/usr/bin/env node
// Usage Monitor reporter. Runs on the computer where Google's `agy` CLI is
// signed in, asks it for the Antigravity limits, and sends them to the server.
//
//   node reporter.mjs --help
//
// One file, no dependencies, Node 20 or newer, on Windows, macOS and Linux.
//
// The first half (up to "command line") is also imported by the server's own
// collector (src/lib/collectors/antigravity.ts), so both judge and read agy the
// same way. public/reporter.mjs is a byte-for-byte copy that the server offers
// for download; tests/reporter.test.ts fails if the two differ.
//
// Quota safety. `/usage` costs no model turn, but a different agy build could
// treat it as a prompt. A run is trusted only when it exits 0 and prints a
// SUCCESS envelope for the `usage` command with zero turns and every token
// counter present and zero. After any other outcome of a launched run, agy is
// not started again until a person says so. This program never reads agy's
// keyring or ~/.gemini, never touches a Google token, and calls no Google
// address: it starts the official CLI and talks to your own server.
import { spawn } from "node:child_process";
import {
  chmodSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

export const TIMEOUT_MS = 15_000;
const KILL_GRACE_MS = 2_000;
const MAX_OUTPUT = 1024 * 1024;
const MAX_STDERR = 64 * 1024;
export const AGY_ARGS = Object.freeze(["-p", "/usage", "--output-format", "json"]);
const TOKEN_KEYS = ["input_tokens", "output_tokens", "thinking_tokens", "cache_read_tokens", "total_tokens"];

/**
 * What a launch produced. Raw stderr is never kept: it can name the account.
 * @typedef {{ stdout: string, code: number | null, signal: string | null, timedOut: boolean, overflow: boolean, signIn?: boolean }} AgyRun
 */
/** @typedef {{ used: number, resetAt: number, code?: string }} AgyWindow */
/** @typedef {{ hour?: AgyWindow, week?: AgyWindow, day?: undefined }} AgyPool */
/** gemini: the Gemini models pool. partner: the Claude and GPT models pool ("3p" in agy's bucket ids).
 * @typedef {{ gemini: AgyPool, partner: AgyPool }} AgyUsage */
/** @typedef {"not_installed" | "not_started" | "scratch" | "signed_out" | "spent" | "timeout" | "overflow" | "exited" | "no_json" | "unfamiliar" | "failed" | "unfinished" | "unsupported" | "no_limits"} ProblemCode */

/**
 * Every way agy can fail to give a reading: what happened and what to do.
 * `paused` ones happened after a launch, so agy is not started again until
 * someone chooses to. Fixed text only; nothing agy printed is ever repeated.
 * @type {Record<ProblemCode, { title: string, next: string, paused: boolean }>}
 */
export const PROBLEMS = {
  not_installed: {
    title: "agy is not installed",
    next: "Install Google's agy CLI and sign in to it. If it is already installed, set AGY_BIN to its full path.",
    paused: false,
  },
  not_started: {
    title: "agy could not be started",
    next: "Set AGY_BIN to the full path of the program itself (agy.exe on Windows, not a .cmd file).",
    paused: false,
  },
  scratch: {
    title: "agy was not run because its scratch folder is not safe",
    next: "Delete the folder usage-meter-agy in the temp directory. It must be empty and belong to this user.",
    paused: false,
  },
  signed_out: {
    title: "agy is signed out",
    next: "Run agy in a terminal and sign in.",
    paused: true,
  },
  spent: {
    title: "agy spent a model turn on /usage",
    next: "This version of agy treats /usage as a prompt. Update agy before trying again.",
    paused: true,
  },
  timeout: {
    title: `agy did not answer within ${TIMEOUT_MS / 1000} seconds`,
    next: "Run agy once in a terminal to see what it is waiting for.",
    paused: true,
  },
  overflow: {
    title: "agy printed far more than a /usage result",
    next: "Update agy (this was tested with 1.5.13).",
    paused: true,
  },
  exited: {
    title: "agy stopped with an error",
    next: "Run agy in a terminal, check that it is signed in, and fix what it reports.",
    paused: true,
  },
  no_json: {
    title: "agy did not print a JSON result",
    next: "Run agy in a terminal and check that it is signed in, or update it (this was tested with 1.5.13).",
    paused: true,
  },
  unfamiliar: {
    title: "agy's answer was not a zero-cost /usage result",
    next: "Update agy (this was tested with 1.5.13).",
    paused: true,
  },
  failed: {
    title: "The agy run failed unexpectedly",
    next: "Run agy in a terminal and check that it works.",
    paused: true,
  },
  unfinished: {
    title: "The last agy run was cut off before it finished",
    next: "This happens if the computer shut down in the middle of a run.",
    paused: true,
  },
  unsupported: {
    title: "agy's /usage format changed",
    next: "Update the Usage Monitor and its reporter, or go back to agy 1.5.13.",
    paused: false,
  },
  no_limits: {
    title: "agy reported no 5-hour or weekly limit",
    next: "Check in agy that the signed-in account has a Google AI plan.",
    paused: false,
  },
};

// ---------------------------------------------------------------- finding agy

/** @param {string} p */
function isRealFile(p) {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
}

/**
 * agy as an absolute path, or null. AGY_BIN must be absolute and wins outright.
 * Otherwise Windows prefers the per-user install, then the absolute directories
 * on PATH. Nothing is resolved against the working directory, so a stray agy
 * beside a project is never picked up.
 * @param {{ env?: Record<string, string | undefined>, platform?: string, isFile?: (p: string) => boolean }} [opts]
 * @returns {string | null}
 */
export function findAgy({ env = process.env, platform = process.platform, isFile = isRealFile } = {}) {
  const win = platform === "win32";
  const p = win ? path.win32 : path.posix;
  const custom = env.AGY_BIN?.trim();
  if (custom) return p.isAbsolute(custom) && isFile(custom) ? custom : null;
  const name = win ? "agy.exe" : "agy";
  const local = env.LOCALAPPDATA?.trim();
  if (win && local && p.isAbsolute(local)) {
    const installed = p.join(local, "agy", "bin", name);
    if (isFile(installed)) return installed;
  }
  for (const dir of (env.PATH ?? env.Path ?? "").split(p.delimiter)) {
    if (!dir || !p.isAbsolute(dir)) continue;
    const candidate = p.join(dir, name);
    if (isFile(candidate)) return candidate;
  }
  return null;
}

// ---------------------------------------------------------------- running agy

/** Only what a CLI needs to find its own login and runtime. No provider keys. */
const ENV_ALLOW = [
  "PATH", "PATHEXT", "SystemRoot", "SYSTEMROOT", "windir", "ComSpec", "SystemDrive",
  "HOME", "USERPROFILE", "HOMEDRIVE", "HOMEPATH", "APPDATA", "LOCALAPPDATA", "PROGRAMDATA",
  "USER", "USERNAME", "LOGNAME", "TEMP", "TMP", "TMPDIR",
  "XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_CACHE_HOME", "XDG_STATE_HOME", "XDG_RUNTIME_DIR",
  "DBUS_SESSION_BUS_ADDRESS", "LANG", "LC_ALL", "PREFIX",
];

/**
 * @param {Record<string, string | undefined>} [source]
 * @returns {Record<string, string>}
 */
export function agyEnv(source = process.env) {
  /** @type {Record<string, string>} */
  const out = { NO_COLOR: "1" };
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
 * @param {string} [root]
 * @returns {string | null}
 */
export function agyCwd(root = tmpdir()) {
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

/** Thrown only when the executable could not be started at all (nothing ran). */
export class AgyNotStarted extends Error {
  /** @param {"spawn" | "cwd"} [reason] "cwd": the scratch folder was unsafe, so no launch was attempted. */
  constructor(reason = "spawn") {
    super(reason);
    this.reason = reason;
  }
}

/** Wording of a CLI that wants a login. "signed in as ..." does not match. */
const SIGN_IN = /\b(sign[ -]in|log[ -]?in|(signed|logged)[ -]out|not (signed|logged) in|unauthenticated|not authenticated|authentication (is )?required|reauthenticate)\b/i;

/**
 * @param {typeof spawn} spawnFn
 * @returns {(bin: string) => Promise<AgyRun>}
 */
export function runAgyWith(spawnFn) {
  return (bin) =>
    new Promise((resolve, reject) => {
      const cwd = agyCwd();
      if (!cwd) {
        reject(new AgyNotStarted("cwd"));
        return;
      }
      /** @type {ReturnType<typeof spawn>} */
      let child;
      try {
        child = spawnFn(bin, [...AGY_ARGS], {
          cwd,
          env: /** @type {any} */ (agyEnv()),
          // stdin closed: a CLI waiting for piped input must not hang the run.
          stdio: ["ignore", "pipe", "pipe"],
          shell: false,
          windowsHide: true,
        });
      } catch {
        reject(new AgyNotStarted());
        return;
      }
      /** @type {Buffer[]} */
      const chunks = [];
      /** @type {Buffer[]} */
      const errChunks = [];
      let size = 0;
      let errSize = 0;
      let overflow = false;
      let timedOut = false;
      let started = false;
      let settled = false;
      let stopping = false;
      /** @type {ReturnType<typeof setTimeout> | undefined} */
      let escalation;
      const finish = (/** @type {number | null} */ code, /** @type {string | null} */ signal) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        clearTimeout(escalation);
        // stderr is only asked one question, then dropped.
        const signIn = SIGN_IN.test(Buffer.concat(errChunks).toString("utf8"));
        resolve({ stdout: Buffer.concat(chunks).toString("utf8"), code, signal, timedOut, overflow, ...(signIn ? { signIn } : {}) });
      };
      const kill = (/** @type {NodeJS.Signals} */ signal) => {
        try {
          child.kill(signal);
        } catch {
          // Already gone, or not ours to signal; the deadline below still settles the run.
        }
      };
      // Stops the child, then makes sure the run settles even if "close" never
      // comes: a helper process that inherited the pipes keeps them open after
      // agy itself is gone, and a run that never settles could never be paused.
      const stop = (/** @type {NodeJS.Signals} */ first) => {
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
      child.stdout?.on("data", (/** @type {Buffer} */ chunk) => {
        size += chunk.length;
        if (size > MAX_OUTPUT) {
          overflow = true;
          stop("SIGKILL");
          return;
        }
        chunks.push(chunk);
      });
      child.stderr?.on("data", (/** @type {Buffer} */ chunk) => {
        if (errSize < MAX_STDERR) errChunks.push(chunk);
        errSize += chunk.length;
      });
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
      child.once("close", (code, signal) => finish(code, signal));
    });
}

// ---------------------------------------------------------------- trust

/** @param {unknown} value @returns {Record<string, unknown> | null} */
const asRecord = (value) =>
  value && typeof value === "object" && !Array.isArray(value) ? /** @type {Record<string, unknown>} */ (value) : null;

/** @param {unknown} value @returns {number | null} */
function num(value) {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  return Number.isFinite(n) ? n : null;
}

/** @param {string} stdout */
function parseEnvelope(stdout) {
  const text = stdout.trim();
  if (!text.startsWith("{")) return null;
  try {
    return asRecord(JSON.parse(text));
  } catch {
    return null;
  }
}

/**
 * True when the run spent a model turn or tokens, which /usage never should.
 * @param {Record<string, unknown>} envelope
 */
export function spentQuota(envelope) {
  if ((num(envelope.num_turns) ?? 0) > 0) return true;
  const usage = asRecord(envelope.usage);
  return usage ? Object.values(usage).some((v) => (num(v) ?? 0) > 0) : false;
}

/**
 * An explicit zero: the number 0, or a string that spells it (protobuf JSON
 * prints 64-bit counters as strings). An empty string, null or a missing field
 * is not a zero, although Number() would read the first as one.
 * @param {unknown} value
 */
function isZero(value) {
  if (typeof value === "number") return value === 0;
  return typeof value === "string" && /^\s*0+(\.0+)?\s*$/.test(value);
}

/**
 * A finished /usage command with explicit zero turns and zero tokens.
 * @param {Record<string, unknown>} envelope
 */
export function isTrustedEnvelope(envelope) {
  if (typeof envelope.status !== "string" || envelope.status.toUpperCase() !== "SUCCESS") return false;
  if (asRecord(envelope.command)?.name !== "usage") return false;
  if (!isZero(envelope.num_turns)) return false;
  const usage = asRecord(envelope.usage);
  // Any other positive counter (a future prompt_tokens, say) is still spend.
  return usage !== null && TOKEN_KEYS.every((k) => isZero(usage[k])) && !spentQuota(envelope);
}

/**
 * The verdict on a launched run: its usage, or the one problem to report.
 * @param {AgyRun} run
 * @returns {{ usage: AgyUsage } | { problem: ProblemCode }}
 */
export function judgeAgyRun(run) {
  const envelope = parseEnvelope(run.stdout);
  if (envelope && spentQuota(envelope)) return { problem: "spent" };
  const clean = !run.timedOut && !run.overflow && run.code === 0 && envelope !== null && isTrustedEnvelope(envelope);
  if (clean) {
    const usage = parseAgyUsage(envelope);
    return usage ? { usage } : { problem: "unsupported" };
  }
  if (run.overflow) return { problem: "overflow" };
  // Before the timeout: a signed-out CLI may print its login address and wait.
  if (run.signIn || SIGN_IN.test(run.stdout)) return { problem: "signed_out" };
  if (run.timedOut) return { problem: "timeout" };
  if (run.code !== 0) return { problem: "exited" };
  return { problem: envelope ? "unfamiliar" : "no_json" };
}

// ---------------------------------------------------------------- parsing

/**
 * The pool-wide buckets. Model-scoped ones (Argon and any future model cap) never match.
 * @type {Record<string, ["gemini" | "partner", "hour" | "week"]>}
 */
const CANONICAL = {
  "gemini-5h": ["gemini", "hour"],
  "gemini-weekly": ["gemini", "week"],
  "3p-5h": ["partner", "hour"],
  "3p-weekly": ["partner", "week"],
};
/** @type {Record<string, "gemini" | "partner">} */
const GROUP_NAMES = { "gemini models": "gemini", "claude and gpt models": "partner" };
/** @type {Record<string, "hour" | "week">} */
const WINDOWS = { "5h": "hour", weekly: "week" };

/** RFC 3339, the only spelling protobuf JSON uses; Date.parse alone would also accept "5". */
const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

/**
 * One bucket's reading, or null when it cannot be trusted. A missing fraction
 * means nothing is left (protobuf JSON drops zero values); a present but
 * malformed or out-of-range fraction (an empty string included) is rejected
 * rather than shown as full. A bucket without a valid reset time is dropped,
 * so no countdown is invented; an unset timestamp (the epoch or earlier) is
 * not a reset time.
 * @param {Record<string, unknown>} bucket
 * @returns {{ used: number, resetAt: number } | null}
 */
function reading(bucket) {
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
 * @param {unknown} envelope
 * @returns {AgyUsage | null}
 */
export function parseAgyUsage(envelope) {
  const data = asRecord(asRecord(asRecord(envelope)?.command)?.data);
  if (!data || !Array.isArray(data.groups)) return null;
  /** @type {AgyUsage} */
  const canonical = { gemini: {}, partner: {} };
  /** @type {AgyUsage} */
  const fallback = { gemini: {}, partner: {} };
  /** @type {Set<string>} */
  const claimed = new Set();
  for (const rawGroup of data.groups) {
    const group = asRecord(rawGroup);
    if (!group) continue;
    const groupPool = GROUP_NAMES[typeof group.name === "string" ? group.name.trim().toLowerCase() : ""];
    for (const rawBucket of Array.isArray(group.buckets) ? group.buckets : []) {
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
  for (const pool of /** @type {const} */ (["gemini", "partner"])) {
    for (const key of /** @type {const} */ (["hour", "week"])) {
      if (!canonical[pool][key] && !claimed.has(`${pool}:${key}`)) canonical[pool][key] = fallback[pool][key];
      if (!canonical[pool][key]) delete canonical[pool][key];
    }
  }
  return canonical;
}

// ---------------------------------------------------------------- the report

export const REPORT_VERSION = 1;
export const TOKEN_HEADER = "x-reporter-token";
export const TOKEN_RE = /^umr_[0-9a-f]{12}_[A-Za-z0-9_-]{43}$/;
/** A reset may be this far outside its window: clocks differ, and agy may answer just after a reset. */
export const RESET_SLACK_MS = 15 * 60_000;
const HOUR_MS = 60 * 60_000;
const WINDOW_LENGTH_MS = { hour: 5 * HOUR_MS, week: 7 * 24 * HOUR_MS };

/** @param {number} resetAt @param {number} lengthMs @param {number} now */
export function saneReset(resetAt, lengthMs, now) {
  return Number.isFinite(resetAt) && resetAt >= now - RESET_SLACK_MS && resetAt <= now + lengthMs + RESET_SLACK_MS;
}

/**
 * The body of POST /api/readings. A window whose reset time is impossible is
 * left out, so one bad window does not cost the others.
 * @param {{ usage: AgyUsage } | { problem: ProblemCode }} outcome
 * @param {number} measuredAt
 * @param {number} [now]
 */
export function buildReport(outcome, measuredAt, now = Date.now()) {
  /** @type {{ source: string, measuredAt: number, windows: AgyPool }[]} */
  const readings = [];
  if ("usage" in outcome) {
    for (const [source, pool] of /** @type {const} */ ([["antigravity", "gemini"], ["antigravity-3p", "partner"]])) {
      /** @type {AgyPool} */
      const windows = {};
      for (const key of /** @type {const} */ (["hour", "week"])) {
        const w = outcome.usage[pool][key];
        if (w && saneReset(w.resetAt, WINDOW_LENGTH_MS[key], now)) windows[key] = { ...w, used: Math.round(w.used * 100) / 100 };
      }
      if (windows.hour || windows.week) readings.push({ source, measuredAt, windows });
    }
  }
  const problem = "problem" in outcome ? outcome.problem : readings.length === 0 ? /** @type {const} */ ("no_limits") : undefined;
  return { v: REPORT_VERSION, sentAt: now, readings, ...(problem ? { problem } : {}) };
}

// ================================================================ command line
// Everything below runs only on the reporting computer.

const DEFAULT_EVERY = 5;
/** The server calls a feed stale after ten minutes without a reading. */
const LATE_EVERY = 8;

/** A message for the person at the terminal. `code` is the exit code. */
class CliError extends Error {
  /** @param {string} message @param {number} [code] */
  constructor(message, code = 2) {
    super(message);
    this.code = code;
  }
}

const HELP = `Usage Monitor reporter: sends this computer's Antigravity limits to your server.

  node reporter.mjs --server <url> --save --once   first run: remember the server and send one report
  node reporter.mjs --install                      print the commands that keep it running

  --server <url>   address of the Usage Monitor, such as http://192.168.1.80:43127
  --token <token>  the reporter token from the server's settings. Other programs can see
                   command lines, so prefer the variable USAGE_REPORTER_TOKEN
  --save           remember the server, the token and where agy is, in a file only you can read
  --once           check once, send, and exit (the default)
  --every <min>    keep running and check every 1 to 60 minutes; with --install, the schedule
  --dry-run        run agy and show what would be sent, without sending it
  --install        print (not run) the commands that schedule it on this system
  --resume         start agy again after a pause. If agy still misbehaves this can
                   cost at most one model turn
  --help           this text

AGY_BIN sets the full path of agy when it is not found.
Exit codes: 0 sent, 1 agy gave no reading, 2 wrong options, 3 the server did not accept the report.`;

/** @param {Record<string, string | undefined>} env @param {string} platform @param {string} home */
export function configDir(env, platform, home) {
  const p = platform === "win32" ? path.win32 : path.posix;
  if (env.USAGE_REPORTER_HOME) return env.USAGE_REPORTER_HOME;
  if (platform === "win32") return p.join(env.APPDATA || p.join(home, "AppData", "Roaming"), "usage-reporter");
  return p.join(env.XDG_CONFIG_HOME || p.join(home, ".config"), "usage-reporter");
}

/** @param {string} raw */
export function serverOrigin(raw) {
  let url;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new CliError("--server must be an address such as http://192.168.1.80:43127");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new CliError("--server must start with http:// or https://");
  if (url.username || url.password) throw new CliError("--server must not contain a user name or password.");
  return url.origin;
}

/** @param {string} file @returns {{ server?: string, token?: string, agy?: string }} */
function readConfig(file) {
  let raw;
  try {
    const st = statSync(file);
    if (typeof process.getuid === "function" && (st.uid !== process.getuid() || (st.mode & 0o077) !== 0)) {
      throw new CliError(`Other users can read ${file}, which holds the token. Run: chmod 600 "${file}"`);
    }
    raw = readFileSync(file, "utf8");
  } catch (error) {
    if (error instanceof CliError) throw error;
    if (/** @type {NodeJS.ErrnoException} */ (error).code === "ENOENT") return {};
    throw new CliError(`Could not read ${file}.`);
  }
  try {
    const parsed = asRecord(JSON.parse(raw));
    if (!parsed) throw new Error();
    const text = (/** @type {string} */ key) => (typeof parsed[key] === "string" ? /** @type {string} */ (parsed[key]) : undefined);
    return { server: text("server"), token: text("token"), agy: text("agy") };
  } catch {
    throw new CliError(`${file} is damaged. Delete it and run again with --server and --save.`);
  }
}

/** Written whole, then swapped in, and never readable by anyone else on the way. @param {string} file @param {unknown} value */
function writePrivate(file, value) {
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.tmp`;
  rmSync(tmp, { force: true });
  writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600, flag: "wx" });
  chmodSync(tmp, 0o600);
  renameSync(tmp, file);
}

/** @param {number} pid */
function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return /** @type {NodeJS.ErrnoException} */ (error).code === "EPERM";
  }
}

/** Longer than any run can last (the timeout plus two kill graces). */
const RUN_MAX_MS = 60_000;

/**
 * What an existing hold file says: a run is going, or why agy is paused.
 * @param {string} file
 * @returns {"busy" | ProblemCode}
 */
function readHold(file, now = Date.now()) {
  let held = null;
  let at = 0;
  try {
    at = statSync(file).mtimeMs;
    held = asRecord(JSON.parse(readFileSync(file, "utf8")));
  } catch {
    // Half-written by a run that has only just begun, or damaged: its age decides.
  }
  if (held && typeof held.problem === "string") {
    return Object.hasOwn(PROBLEMS, held.problem) ? /** @type {ProblemCode} */ (held.problem) : "failed";
  }
  const recent = Math.abs(now - (num(held?.at) ?? at)) < RUN_MAX_MS;
  const pid = num(held?.pid);
  return recent && (pid === null || alive(pid)) ? "busy" : "unfinished";
}

/**
 * The pause outlives this process, because a scheduler starts a new one each
 * time. The file is created before agy is launched and removed only after a
 * run that cost nothing, so even a crash or a power cut in the middle leaves
 * agy paused. Creating it is also the lock that keeps two runs apart.
 * @param {string} file
 * @returns {"taken" | "busy" | ProblemCode}
 */
export function takeHold(file, now = Date.now()) {
  let made = false;
  try {
    mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    made = true;
    writeFileSync(file, JSON.stringify({ pid: process.pid, at: now }), { flag: "wx", mode: 0o600 });
    return "taken";
  } catch (error) {
    if (made && /** @type {NodeJS.ErrnoException} */ (error).code === "EEXIST") return readHold(file, now);
    throw new CliError(`Could not write ${file}, so agy was not run: without that file a misbehaving agy could not be paused.`);
  }
}

/**
 * Runs agy unless it is paused. Null when another run is still going.
 * @param {{ bin: string | null, holdFile: string, run?: (bin: string) => Promise<AgyRun> }} opts
 * @returns {Promise<{ usage: AgyUsage } | { problem: ProblemCode } | null>}
 */
export async function checkAgy({ bin, holdFile, run = runAgyWith(spawn) }) {
  if (!bin) return { problem: "not_installed" };
  const hold = takeHold(holdFile);
  if (hold === "busy") return null;
  if (hold !== "taken") return { problem: hold };
  /** @type {{ usage: AgyUsage } | { problem: ProblemCode }} */
  let outcome;
  try {
    outcome = judgeAgyRun(await run(bin));
  } catch (error) {
    if (error instanceof AgyNotStarted) outcome = { problem: error.reason === "cwd" ? "scratch" : "not_started" };
    else outcome = { problem: "failed" };
  }
  if ("problem" in outcome && PROBLEMS[outcome.problem].paused) writePrivate(holdFile, { problem: outcome.problem });
  else rmSync(holdFile, { force: true });
  return outcome;
}

/** @param {string} server @param {string} token @param {unknown} report */
async function send(server, token, report) {
  let res;
  try {
    res = await fetch(`${server}/api/readings`, {
      method: "POST",
      headers: { "content-type": "application/json", [TOKEN_HEADER]: token },
      body: JSON.stringify(report),
      // Following a redirect could hand the token to another server.
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (error) {
    const cause = /** @type {any} */ (error)?.cause?.code;
    throw new CliError(`Could not reach ${server}${typeof cause === "string" ? ` (${cause})` : ""}. Check the address and that the server is running.`, 3);
  }
  const body = asRecord(await res.json().catch(() => null));
  if (res.ok) return body;
  if (res.status >= 300 && res.status < 400) throw new CliError(`${server} sends visitors to another address. Use that address with --server.`, 3);
  if (res.status === 401) throw new CliError("The server does not accept this token. It may have been revoked: add a new reporter in the server's settings.", 3);
  if (body?.code === "clock" && typeof body.serverTime === "number") {
    const minutes = Math.round((Date.now() - body.serverTime) / 60_000);
    throw new CliError(`This computer's clock is ${Math.abs(minutes)} minutes ${minutes > 0 ? "ahead of" : "behind"} the server's. Correct the clock on one of them.`, 3);
  }
  const said = typeof body?.error === "string" ? body.error.replace(/[^\x20-\x7e]/g, " ").slice(0, 300) : "";
  throw new CliError(`The server answered ${res.status}. ${said}`.trim(), 3);
}

const TASK = "usage-reporter";
const psQuote = (/** @type {string} */ s) => `'${s.replaceAll("'", "''")}'`;
const xml = (/** @type {string} */ s) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const unit = (/** @type {string} */ s) => `"${s.replaceAll("\\", "\\\\").replaceAll('"', '\\"').replaceAll("%", "%%").replaceAll("$", "$$$$")}"`;

/**
 * The commands that schedule `reporter.mjs --once`, as text to paste. They hold
 * no token: the scheduled run reads the saved file.
 * @param {{ platform: string, node: string, script: string, every: number }} opts
 */
export function installCommands({ platform, node, script, every }) {
  if (platform === "win32") {
    return `# Paste into PowerShell. No administrator rights are needed.
# conhost --headless keeps a console window from flashing up on every run.
$action = New-ScheduledTaskAction -Execute "$env:SystemRoot\\System32\\conhost.exe" -Argument ${psQuote(`--headless "${node}" "${script}" --once`)}
$trigger = New-ScheduledTaskTrigger -Once -At (Get-Date) -RepetitionInterval (New-TimeSpan -Minutes ${every})
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 5)
Register-ScheduledTask -TaskName ${psQuote(TASK)} -Action $action -Trigger $trigger -Settings $settings -Force

# To remove it later:
# Unregister-ScheduledTask -TaskName ${psQuote(TASK)} -Confirm:$false`;
  }
  if (platform === "darwin") {
    const label = `local.${TASK}`;
    return `# Paste into Terminal.
mkdir -p ~/Library/LaunchAgents
cat > ~/Library/LaunchAgents/${label}.plist <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>${label}</string>
  <key>ProgramArguments</key><array>
    <string>${xml(node)}</string>
    <string>${xml(script)}</string>
    <string>--once</string>
  </array>
  <key>RunAtLoad</key><true/>
  <key>StartInterval</key><integer>${every * 60}</integer>
</dict></plist>
PLIST
launchctl bootout gui/$(id -u)/${label} 2>/dev/null
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/${label}.plist

# To remove it later:
# launchctl bootout gui/$(id -u)/${label}; rm ~/Library/LaunchAgents/${label}.plist`;
  }
  return `# Paste into a terminal. No root rights are needed.
mkdir -p ~/.config/systemd/user
cat > ~/.config/systemd/user/${TASK}.service <<'UNIT'
[Unit]
Description=Send Antigravity limits to the Usage Monitor

[Service]
Type=oneshot
ExecStart=${unit(node)} ${unit(script)} --once
UNIT
cat > ~/.config/systemd/user/${TASK}.timer <<'UNIT'
[Unit]
Description=Send Antigravity limits to the Usage Monitor every ${every} minutes

[Timer]
OnActiveSec=5s
OnUnitActiveSec=${every}min

[Install]
WantedBy=timers.target
UNIT
systemctl --user daemon-reload
systemctl --user enable --now ${TASK}.timer

# See its last messages:  journalctl --user -u ${TASK} -n 20
# To remove it later:
# systemctl --user disable --now ${TASK}.timer; rm ~/.config/systemd/user/${TASK}.{service,timer}`;
}

/** @param {{ readings: { source: string, windows: AgyPool }[] }} report */
function summary(report) {
  const names = /** @type {Record<string, string>} */ ({ antigravity: "Gemini", "antigravity-3p": "partner models" });
  const pct = (/** @type {AgyWindow | undefined} */ w) => (w ? `${Math.round(w.used)}%` : "none");
  return report.readings.map((r) => `${names[r.source]}: 5-hour ${pct(r.windows.hour)}, week ${pct(r.windows.week)}`).join("; ");
}

/** @param {string[]} argv */
async function main(argv) {
  const say = (/** @type {string} */ line) => console.log(line);
  let flags;
  try {
    flags = parseArgs({
      args: argv,
      options: {
        server: { type: "string" },
        token: { type: "string" },
        every: { type: "string" },
        once: { type: "boolean" },
        save: { type: "boolean" },
        "dry-run": { type: "boolean" },
        install: { type: "boolean" },
        resume: { type: "boolean" },
        help: { type: "boolean", short: "h" },
      },
    }).values;
  } catch (error) {
    // Only the option's name: a mistyped line may have the token in it.
    const option = /'(--?[a-z-]+)/i.exec(/** @type {Error} */ (error).message)?.[1];
    throw new CliError(`${option ? `Something is wrong with ${option}.` : "Unexpected text on the command line."} See --help.`);
  }
  if (flags.help) return say(HELP);

  const every = flags.every === undefined ? undefined : Number(flags.every);
  if (every !== undefined && !(Number.isInteger(every) && every >= 1 && every <= 60)) {
    throw new CliError("--every takes a whole number of minutes from 1 to 60.");
  }
  if (every !== undefined && every > LATE_EVERY) {
    say(`Note: the screens mark a feed out of date after 10 minutes, so use --every ${LATE_EVERY} or less.`);
  }

  const dir = configDir(process.env, process.platform, homedir());
  const configFile = path.join(dir, "config.json");
  const holdFile = path.join(dir, "agy-hold.json");
  const saved = readConfig(configFile);
  const rawServer = flags.server ?? (process.env.USAGE_REPORTER_SERVER || saved.server);
  const token = (flags.token ?? (process.env.USAGE_REPORTER_TOKEN || saved.token))?.trim();
  const server = rawServer === undefined ? undefined : serverOrigin(rawServer);
  if (token !== undefined && !TOKEN_RE.test(token)) throw new CliError("That is not a reporter token. It starts with umr_ and comes from the server's settings.");
  // The saved place first (a scheduler's PATH is short), but agy may have moved since.
  const locate = () => (!process.env.AGY_BIN && saved.agy && path.isAbsolute(saved.agy) && isRealFile(saved.agy) ? saved.agy : findAgy());

  if (flags.save) {
    if (!server || !token) throw new CliError("--save needs --server and a token (USAGE_REPORTER_TOKEN).");
    const agy = locate();
    writePrivate(configFile, { server, token, ...(agy ? { agy } : {}) });
    say(`Saved to ${configFile}`);
  }
  if (flags.install) {
    if (!flags.save && !(saved.server && saved.token)) {
      throw new CliError("Run once with --server <url> --save first, so the scheduled run knows the server and token.");
    }
    return say(installCommands({
      platform: process.platform,
      node: process.execPath,
      script: fileURLToPath(import.meta.url),
      every: every ?? DEFAULT_EVERY,
    }));
  }
  if (flags.resume) {
    // A run in progress holds the same file; taking it away would allow a second one.
    if (readHold(holdFile) !== "busy") rmSync(holdFile, { force: true });
    say("The pause is cleared. Starting agy once.");
  }
  if (flags.save && !flags.once && !flags.resume && !flags["dry-run"] && every === undefined) return;
  if (!flags["dry-run"] && (!server || !token)) {
    throw new CliError("Which server? Use --server <url> and a token (USAGE_REPORTER_TOKEN). See --help.");
  }

  const round = async () => {
    const measuredAt = Date.now();
    const outcome = await checkAgy({ bin: locate(), holdFile });
    if (!outcome) {
      say("Another reporter run is still going, so this one did nothing.");
      return 0;
    }
    const report = buildReport(outcome, measuredAt);
    if (report.problem) {
      const p = PROBLEMS[report.problem];
      const again = p.paused ? `\nagy is paused. When that is fixed, run: node "${fileURLToPath(import.meta.url)}" --resume` : "";
      console.error(`${p.title}. ${p.next}${again}`);
    }
    if (flags["dry-run"]) {
      say(`Nothing was sent. This is what would go to ${server ?? "the server"}:\n${JSON.stringify(report, null, 2)}`);
      return report.problem ? 1 : 0;
    }
    const answer = await send(/** @type {string} */ (server), /** @type {string} */ (token), report);
    if (report.problem) say("The server was told.");
    else say(`Sent. ${summary(report)}`);
    if (Array.isArray(answer?.ignored) && answer.ignored.some((i) => asRecord(i)?.reason === "off")) {
      say("The Antigravity feeds are switched off in the server's settings, so this will not be shown.");
    }
    return report.problem ? 1 : 0;
  };

  if (every === undefined || flags.once) {
    process.exitCode = await round();
    return;
  }
  say(`Checking every ${every} minute${every === 1 ? "" : "s"}. Press Ctrl+C to stop.`);
  for (;;) {
    try {
      await round();
    } catch (error) {
      if (!(error instanceof CliError)) throw error;
      console.error(error.message);
    }
    await new Promise((resolve) => setTimeout(resolve, every * 60_000));
  }
}

// Only when started as a program: the server and the tests import this file.
const entry = process.argv[1];
if (entry && import.meta.url.startsWith("file:") && path.basename(entry) === path.basename(fileURLToPath(import.meta.url))) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error instanceof CliError ? error.message : `The reporter failed unexpectedly (${error?.code ?? error?.name ?? "unknown"}).`);
    process.exitCode = error instanceof CliError ? error.code : 3;
  });
}
