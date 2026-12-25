import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { CollectorWindows } from "@/lib/collectors/types";
import { STALE_FEED_MS, windowMs } from "@/lib/quotas";
import { onlyKeys, SettingError } from "@/lib/setting-error";
import { dataDir } from "@/lib/store";
import { WINDOW_KEYS, type CollectorProviderStatus, type FeedSource, type WindowKey } from "@/lib/types";
import { PROBLEMS, type ProblemCode, REPORT_VERSION, saneReset, TOKEN_RE } from "../../scripts/reporter.mjs";

/**
 * Reporters: other computers that send readings to POST /api/readings, for
 * plans whose limits can only be read where the user is signed in. Server only.
 *
 * Each has its own token, kept here only as a hash and good for nothing but
 * reporting the sources listed beside it. A token has 256 random bits, so a
 * plain SHA-256 is enough; a slow password hash would only slow every report.
 * Revoking one deletes its record.
 */

/**
 * What a reporter may send: per source, the windows it has and the label each
 * must carry. Another collector that reads a login on its own machine (claude,
 * codex, grok-sub) could be added with one line here and a reader in
 * scripts/reporter.mjs.
 */
const REPORTABLE: Partial<Record<FeedSource, Partial<Record<WindowKey, { code?: string }>>>> = {
  antigravity: { hour: { code: "5H" }, week: {} },
  "antigravity-3p": { hour: { code: "5H" }, week: {} },
};
export const REPORTABLE_SOURCES = Object.keys(REPORTABLE) as FeedSource[];

export const REPORTERS_MAX = 16;
export const REPORTER_NAME_MAX = 32;
/** A full report is under 1 KB. */
export const REPORT_MAX_BYTES = 8 * 1024;
/** How far a reporter's clock may be from this one. */
export const CLOCK_SKEW_MS = 5 * 60_000;
/** A reading older than this when it was sent is not worth showing. */
const READING_MAX_AGE_MS = STALE_FEED_MS;
export const REPORTS_PER_MINUTE = 12;

type Reporter = {
  id: string;
  name: string;
  tokenHash: string;
  createdAt: number;
  sources: FeedSource[];
  /** Last accepted report, by this server's clock. */
  seenAt?: number;
  /** The `sentAt` of that report, by the reporter's clock. Only a later one is accepted. */
  sentAt?: number;
  /** When each source was last read, by this server's clock. */
  readAt: Partial<Record<FeedSource, number>>;
  problem?: ProblemCode;
};

/** The file exists but cannot be used. Never treated as "no reporters", which would then be saved over it. */
export class ReportersFileError extends Error {
  constructor() {
    super("The reporter list (data/reporters.json) is unreadable or damaged. Restore or delete that file, then add the reporters again.");
  }
}

const file = () => path.join(dataDir(), "reporters.json");

async function readAll(): Promise<Reporter[]> {
  let raw: string;
  try {
    raw = await readFile(file(), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return [];
    throw new ReportersFileError();
  }
  try {
    const list = (JSON.parse(raw) as { reporters: Reporter[] }).reporters;
    const valid = list.every((r) =>
      typeof r.id === "string" && typeof r.name === "string" && /^[0-9a-f]{64}$/.test(r.tokenHash) &&
      Array.isArray(r.sources) && r.readAt !== null && typeof r.readAt === "object");
    if (valid) return list;
  } catch {
    // Falls through to the one error.
  }
  throw new ReportersFileError();
}

let chain: Promise<unknown> = Promise.resolve();

/** Serialized read-change-write, replaced in one rename. `change` returns the new list, or null to leave the file alone. */
function update<T>(change: (list: Reporter[]) => { list: Reporter[] | null; result: T }): Promise<T> {
  const op = async () => {
    const { list, result } = change(await readAll());
    if (list) {
      await mkdir(dataDir(), { recursive: true });
      const tmp = `${file()}.tmp`;
      await writeFile(tmp, JSON.stringify({ version: 1, reporters: list }, null, 2), { mode: 0o600 });
      await rename(tmp, file());
    }
    return result;
  };
  const run = chain.then(op, op);
  chain = run.catch(() => undefined);
  return run;
}

// ---------------------------------------------------------------- what settings shows

export type ReporterView = {
  id: string;
  name: string;
  createdAt: number;
  sources: FeedSource[];
  /** Last accepted report; absent while waiting for the first. */
  seenAt?: number;
  /** waiting: never reported. late: silent for ten minutes. problem: it reports, but agy gives it no reading. */
  state: "waiting" | "ok" | "late" | "problem";
  /** What is wrong on that computer and what to do there. */
  title?: string;
  next?: string;
  /** agy will not be started there again until someone runs the reporter with --resume. */
  paused?: boolean;
};

function view(r: Reporter, now: number): ReporterView {
  const problem = r.problem && PROBLEMS[r.problem];
  const state = r.seenAt === undefined ? "waiting" : now - r.seenAt >= STALE_FEED_MS ? "late" : problem ? "problem" : "ok";
  return {
    id: r.id,
    name: r.name,
    createdAt: r.createdAt,
    sources: r.sources,
    ...(r.seenAt !== undefined ? { seenAt: r.seenAt } : {}),
    state,
    ...(problem ? { title: problem.title, next: problem.next, paused: problem.paused } : {}),
  };
}

export async function listReporters(now = Date.now()): Promise<ReporterView[]> {
  return (await readAll()).map((r) => view(r, now));
}

const hash = (token: string) => createHash("sha256").update(token).digest("hex");

/** Adds a reporter and returns its token, which is never available again. Throws SettingError. */
export function addReporter(raw: unknown, now = Date.now()): Promise<{ reporter: ReporterView; token: string }> {
  const body = onlyKeys(raw, ["name", "sources"], "The reporter");
  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (!name || name.length > REPORTER_NAME_MAX || /[\p{C}\p{Zl}\p{Zp}]/u.test(name)) {
    throw new SettingError(`Give the computer a name of 1 to ${REPORTER_NAME_MAX} characters.`);
  }
  const sources = body.sources === undefined ? REPORTABLE_SOURCES : body.sources;
  if (!Array.isArray(sources) || sources.length === 0 || !sources.every((s) => REPORTABLE_SOURCES.includes(s))) {
    throw new SettingError(`sources must be a list of: ${REPORTABLE_SOURCES.join(", ")}.`);
  }
  return update((list) => {
    if (list.length >= REPORTERS_MAX) throw new SettingError(`There are already ${REPORTERS_MAX} reporters. Revoke one first.`);
    if (list.some((r) => r.name.toLowerCase() === name.toLowerCase())) {
      throw new SettingError(`There is already a reporter called ${name}. Choose another name, or revoke that one first.`);
    }
    const id = randomBytes(6).toString("hex");
    const token = `umr_${id}_${randomBytes(32).toString("base64url")}`;
    const reporter: Reporter = { id, name, tokenHash: hash(token), createdAt: now, sources: [...new Set(sources as FeedSource[])], readAt: {} };
    return { list: [...list, reporter], result: { reporter: view(reporter, now), token } };
  });
}

/** Deletes a reporter, and with it its token. False when there is none. */
export function revokeReporter(id: string): Promise<boolean> {
  return update((list) => {
    const kept = list.filter((r) => r.id !== id);
    const found = kept.length < list.length;
    return { list: found ? kept : null, result: found };
  });
}

// ---------------------------------------------------------------- receiving a report

/** The reporter this token belongs to, or null. */
export async function authenticateReporter(token: string | null): Promise<{ id: string; name: string } | null> {
  if (!token || !TOKEN_RE.test(token)) return null;
  const found = (await readAll()).find((r) => r.id === token.slice(4, 16));
  if (!found) return null;
  return timingSafeEqual(Buffer.from(hash(token), "hex"), Buffer.from(found.tokenHash, "hex")) ? { id: found.id, name: found.name } : null;
}

const recent = new Map<string, number[]>();

/** Counts a report against its reporter's limit; false when it is over. Only authenticated callers get here, so the map stays small. */
export function reportAllowed(id: string, now = Date.now()): boolean {
  const times = (recent.get(id) ?? []).filter((t) => t > now - 60_000 && t <= now);
  if (times.length >= REPORTS_PER_MINUTE) return false;
  recent.set(id, [...times, now]);
  return true;
}

/** A report this server will not take. `code` lets the reporter explain a clock that is off. */
export class ReportError extends Error {
  constructor(message: string, readonly status = 400, readonly code?: "clock" | "replay") {
    super(message);
  }
}

export type Reading = { source: FeedSource; windows: CollectorWindows; at: number };

const isMs = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value > 0;

function parseWindows(raw: unknown, source: FeedSource, now: number): CollectorWindows {
  const spec = REPORTABLE[source] ?? {};
  const body = onlyKeys(raw, Object.keys(spec), `${source} windows`);
  const out: CollectorWindows = {};
  for (const key of WINDOW_KEYS) {
    if (!(key in body)) continue;
    const where = `${source} ${key}`;
    const w = onlyKeys(body[key], ["used", "resetAt", "code"], where);
    const code = spec[key]?.code;
    if (typeof w.used !== "number" || !(w.used >= 0 && w.used <= 100)) throw new SettingError(`${where}: used must be a percentage from 0 to 100.`);
    if (w.code !== code) throw new SettingError(`${where}: code must be ${code ?? "left out"}.`);
    if (!isMs(w.resetAt) || !saneReset(w.resetAt, windowMs(key, code), now)) {
      throw new SettingError(`${where}: resetAt is not a possible reset time for this window.`);
    }
    out[key] = { used: w.used, resetAt: w.resetAt, ...(code ? { code } : {}) };
  }
  if (Object.keys(out).length === 0) throw new SettingError(`${source} has no windows.`);
  return out;
}

/** Everything about a report that can be checked without knowing who sent it. Throws ReportError or SettingError. */
function parseReport(raw: unknown, now: number): { sentAt: number; readings: Reading[]; problem?: ProblemCode } {
  const body = onlyKeys(raw, ["v", "sentAt", "readings", "problem"], "The report");
  if (body.v !== REPORT_VERSION) throw new ReportError("This server reads another report version. Download reporter.mjs from it again.");
  if (!isMs(body.sentAt)) throw new SettingError("sentAt must be a time in milliseconds.");
  const sentAt = body.sentAt;
  if (Math.abs(now - sentAt) > CLOCK_SKEW_MS) throw new ReportError("The reporter's clock is too far from the server's.", 409, "clock");
  if (body.problem !== undefined && !(typeof body.problem === "string" && Object.hasOwn(PROBLEMS, body.problem))) {
    throw new SettingError("problem is not a known code.");
  }
  if (!Array.isArray(body.readings) || body.readings.length > REPORTABLE_SOURCES.length) throw new SettingError("readings must be a short list.");
  if (body.readings.length === 0 && body.problem === undefined) throw new SettingError("The report has neither a reading nor a problem.");
  const readings = body.readings.map((item): Reading => {
    const r = onlyKeys(item, ["source", "measuredAt", "windows"], "A reading");
    const source = r.source as FeedSource;
    if (typeof source !== "string" || !REPORTABLE_SOURCES.includes(source)) throw new SettingError("A reading has a source this server does not take from reporters.");
    if (!isMs(r.measuredAt) || r.measuredAt > sentAt || sentAt - r.measuredAt > READING_MAX_AGE_MS) {
      throw new SettingError(`${source}: measuredAt must be within ten minutes before sentAt.`);
    }
    // Its age is what counts, so a clock that is a little off does not shift the reading.
    return { source, windows: parseWindows(r.windows, source, now), at: now - (sentAt - r.measuredAt) };
  });
  if (new Set(readings.map((r) => r.source)).size !== readings.length) throw new SettingError("A source appears twice.");
  return { sentAt, readings, ...(body.problem !== undefined ? { problem: body.problem as ProblemCode } : {}) };
}

/**
 * Checks a report from an authenticated reporter and records that it came.
 * Returns the readings, for the caller to store. The replay check and the
 * record are one step, so the same report sent twice at once counts once.
 */
export async function acceptReport(id: string, raw: unknown, now = Date.now()): Promise<Reading[]> {
  const { sentAt, readings, problem } = parseReport(raw, now);
  return update((list) => {
    const reporter = list.find((r) => r.id === id);
    if (!reporter) throw new ReportError("Unknown reporter.", 401);
    const foreign = readings.find((r) => !reporter.sources.includes(r.source));
    if (foreign) throw new ReportError(`This token may not report ${foreign.source}.`, 403);
    if (reporter.sentAt !== undefined && sentAt <= reporter.sentAt) {
      throw new ReportError("This report, or a later one, has already been received.", 409, "replay");
    }
    const next: Reporter = {
      ...reporter,
      seenAt: now,
      sentAt,
      readAt: { ...reporter.readAt, ...Object.fromEntries(readings.map((r) => [r.source, r.at])) },
      problem,
    };
    return { list: list.map((r) => (r === reporter ? next : r)), result: readings };
  });
}

// ---------------------------------------------------------------- what the rest of the server asks

/** Sources some reporter has sent at least once. Empty when the list cannot be read: the screens must keep working. */
export async function reportedSources(): Promise<Set<FeedSource>> {
  const list = await readAll().catch(() => []);
  return new Set(list.flatMap((r) => Object.keys(r.readAt) as FeedSource[]));
}

const clockText = (at: number) =>
  new Date(at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/** The status of a source while a reporter keeps it up to date. */
export function reportedStatus({ id, label }: Pick<CollectorProviderStatus, "id" | "label">, name: string): CollectorProviderStatus {
  return { id, label, state: "ok", detail: `From ${name}.`, code: "ok", title: `${label} is working`, fix: [] };
}

/**
 * Collector statuses with reporters taken into account: where this host got no
 * reading itself, a source that a reporter feeds is as healthy as its reports.
 */
export async function withReporters(statuses: CollectorProviderStatus[], now = Date.now()): Promise<CollectorProviderStatus[]> {
  const list = await readAll().catch(() => []);
  return statuses.map((status) => {
    if (status.state === "ok" || status.code === "off") return status;
    const source = status.id;
    const best = list
      .filter((r) => r.readAt[source] !== undefined)
      .sort((a, b) => (b.readAt[source] ?? 0) - (a.readAt[source] ?? 0))[0];
    const at = best?.readAt[source];
    if (!best || at === undefined) return status;
    if (now - at < STALE_FEED_MS) return reportedStatus(status, best.name);
    const base = { id: status.id, label: status.label, state: "error" as const };
    const problem = best.problem && PROBLEMS[best.problem];
    // A report is still coming in, so the computer is fine and agy is not.
    if (problem && best.seenAt !== undefined && now - best.seenAt < STALE_FEED_MS) {
      return {
        ...base,
        detail: `${best.name}: ${problem.title}. ${problem.next}`,
        code: problem.paused ? "paused" : best.problem === "unsupported" ? "format-changed" : best.problem === "no_limits" ? "no-plan" : "unknown",
        title: `On ${best.name}, ${problem.title.replace(/^The /, "the ")}`,
        fix: [
          { text: problem.next },
          ...(problem.paused ? [{ text: "Then run the reporter there once with --resume. If agy still misbehaves, that can cost at most one model turn." }] : []),
        ],
      };
    }
    return {
      ...base,
      detail: `${best.name} has sent no reading since ${clockText(at)}.`,
      code: "unknown",
      title: `${best.name} has stopped reporting ${status.label}`,
      fix: [{ text: `Check that ${best.name} is on, can reach this server, and that its reporter is scheduled.`, href: "/config#feeds", linkLabel: "Open feed settings" }],
    };
  });
}
