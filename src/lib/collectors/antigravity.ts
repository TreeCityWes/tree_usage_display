import { spawn } from "node:child_process";
import { cred, env } from "@/lib/collectors/http";
import type { AdapterResult, AdapterStatus } from "@/lib/collectors/types";
import {
  AgyNotStarted,
  type AgyRun,
  type AgyUsage,
  findAgy,
  judgeAgyRun,
  PROBLEMS,
  type ProblemCode,
  runAgyWith,
} from "../../../scripts/reporter.mjs";

/**
 * Antigravity (Google AI Pro/Ultra) quota via the official `agy` CLI's own
 * `/usage` command: `agy -p /usage --output-format json` (tested with agy
 * 1.5.13), run on this host. Opt-in with ANTIGRAVITY_USAGE=1. Google publishes
 * no usage API; the command is official but its JSON shape is not documented.
 *
 * Launching, judging and reading agy live in scripts/reporter.mjs, which does
 * the same on another computer and posts here (src/lib/reporters.ts). This file
 * adds what a long-running server needs: consent, one shared run, and the pause.
 *
 * Quota safety. Any outcome of a launched run other than a zero-cost /usage
 * result pauses the collector until an admin chooses "Try again", the opt-in is
 * switched off, or the server restarts, so each of those can cost at most one
 * turn. A run that is still in flight is never launched a second time, and
 * every launched run settles within the timeout plus two kill graces. A missing
 * executable is not a launch and only skips.
 */

export {
  AGY_ARGS,
  AgyNotStarted,
  agyCwd,
  agyEnv,
  isTrustedEnvelope,
  parseAgyUsage,
  runAgyWith,
  spentQuota,
} from "../../../scripts/reporter.mjs";
export type { AgyRun, AgyUsage };

const CACHE_MS = 60_000;

export type AgyRunner = (bin: string) => Promise<AgyRun>;

type Load = { usage: AgyUsage; at: number } | { status: AdapterStatus };

/** The agy executable as an absolute path, or null. See findAgy for the rules. */
export function resolveAgy(): string | null {
  return findAgy({ env: { ...process.env, AGY_BIN: env("AGY_BIN") } });
}

/** For the roster: hide the feeds on a host with no agy, even when opted in. */
export function agyAvailable(): boolean {
  return resolveAgy() !== null;
}

let runner: AgyRunner = runAgyWith(spawn);
let resolver: () => string | null = resolveAgy;
/** The last clean reading and when its run was launched. */
let cached: { at: number; result: Load } | null = null;
/** The run in progress. Never replaced while it is unsettled, however old it is. */
let inFlight: Promise<Load> | null = null;
/** How the last attempt ended, for the settings page. */
let last: { problem: ProblemCode } | { okAt: number } | null = null;

/** Why agy may not be started again, or null. */
function pausedBy(): ProblemCode | null {
  return last && "problem" in last && PROBLEMS[last.problem].paused ? last.problem : null;
}

/** Tests only: swap the runner and resolver, and clear the cache and pause. */
export function setAgyForTests(opts?: { runner?: AgyRunner; resolve?: () => string | null }) {
  runner = opts?.runner ?? runAgyWith(spawn);
  resolver = opts?.resolve ?? resolveAgy;
  cached = null;
  inFlight = null;
  last = null;
}

// ---------------------------------------------------------------- loading

const SETTINGS = { href: "/config#feeds", linkLabel: "Open feed settings" };

function failed(problem: ProblemCode): { status: AdapterStatus } {
  const { title, next, paused } = PROBLEMS[problem];
  const tail = paused ? " Collection is paused until you choose Try again in settings." : "";
  const detail = `${title}. ${next}${tail}`;
  // Not here is not broken: the feed may be read on another computer.
  if (problem === "not_installed") return { status: { state: "skipped", code: "not-configured", detail } };
  return {
    status: {
      state: paused || problem === "unsupported" ? "error" : "skipped",
      code: paused ? "paused" : problem === "unsupported" ? "format-changed" : "unknown",
      detail,
      title,
      fix: [{ text: next }, ...(paused ? [{ text: "Then choose Try again, under Where Antigravity is read.", ...SETTINGS }] : [])],
    },
  };
}

async function load(): Promise<Load> {
  const at = Date.now();
  const bin = resolver();
  let outcome: ReturnType<typeof judgeAgyRun>;
  try {
    outcome = bin ? judgeAgyRun(await runner(bin)) : { problem: "not_installed" };
  } catch (err) {
    outcome = { problem: err instanceof AgyNotStarted ? (err.reason === "cwd" ? "scratch" : "not_started") : "failed" };
  }
  if ("problem" in outcome) {
    last = { problem: outcome.problem };
    return failed(outcome.problem);
  }
  last = { okAt: at };
  return { usage: outcome.usage, at };
}

/** One CLI run shared by both feeds, at most once a minute. Consent is checked before the cache. */
async function loadShared(): Promise<Load> {
  if ((await cred("ANTIGRAVITY_USAGE")) !== "1") {
    // Opting out clears both the cached reading and any pause.
    cached = null;
    last = null;
    return {
      status: {
        state: "skipped",
        detail: "Opt in with ANTIGRAVITY_USAGE=1 to run the local agy CLI's /usage command (undocumented output).",
      },
    };
  }
  const paused = pausedBy();
  if (paused) return failed(paused);
  // A run still in flight is shared however long it has been going: launching
  // a second one beside a run of unknown outcome is exactly what the pause is for.
  if (inFlight) return inFlight;
  const now = Date.now();
  if (cached && now - cached.at < CACHE_MS) return cached.result;
  const run: Promise<Load> = load()
    .then((result) => {
      if ("usage" in result) cached = { at: now, result };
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

async function collectPool(pool: keyof AgyUsage, feedId: string): Promise<AdapterResult> {
  const result = await loadShared();
  if ("status" in result) return { status: result.status };
  const windows = result.usage[pool];
  if (!windows.hour && !windows.week) {
    return { status: { state: "error", code: "no-plan", detail: "agy /usage had no 5-hour or weekly limit for this pool." } };
  }
  return {
    feedId,
    windows,
    readAt: result.at,
    status: { state: "ok", detail: `5h ${pct(windows.hour)} · week ${pct(windows.week)}` },
  };
}

export function collectAntigravity(): Promise<AdapterResult> {
  return collectPool("gemini", "antigravity");
}

export function collectAntigravityPartner(): Promise<AdapterResult> {
  return collectPool("partner", "antigravity-3p");
}

/** The state of agy on this host, for the settings page. */
export type AgyLocalStatus = {
  /** off: not opted in. waiting: opted in, not run yet. */
  state: "off" | "waiting" | "ok" | "problem";
  /** True when agy will not be started again until someone chooses Try again. */
  paused: boolean;
  /** What is wrong and what to do about it. Only with `problem`. */
  title?: string;
  next?: string;
  /** When agy last answered, epoch ms. Only with `ok`. */
  okAt?: number;
};

export async function agyLocalStatus(): Promise<AgyLocalStatus> {
  if ((await cred("ANTIGRAVITY_USAGE")) !== "1") return { state: "off", paused: false };
  let problem = pausedBy();
  if (!problem) {
    // Looked up afresh: agy may have been installed, or removed, since the last run.
    const before = last && "problem" in last && last.problem !== "not_installed" ? last.problem : null;
    problem = resolver() === null ? "not_installed" : before;
  }
  if (problem) {
    const { title, next, paused } = PROBLEMS[problem];
    return { state: "problem", paused, title, next };
  }
  return last && "okAt" in last ? { state: "ok", paused: false, okAt: last.okAt } : { state: "waiting", paused: false };
}

/** Lifts the pause, so the next collection starts agy once more. Only on an admin's request. */
export function resumeAgy(): void {
  if (pausedBy()) last = null;
}
