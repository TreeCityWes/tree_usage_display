import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { tickStore } from "@/lib/quotas";
import { createDefaultStore, migrateStore } from "@/lib/seed";
import type { Store } from "@/lib/types";

const DEFAULT_DATA_DIR = path.join(process.cwd(), "data");

/** Where every data file lives: STORE_DIR, or `data/` beside the app. */
export function dataDir(): string {
  return process.env.STORE_DIR || DEFAULT_DATA_DIR;
}

function storePath(): string {
  return path.join(dataDir(), "store.json");
}

let memory: Store | null = null;
let chain = Promise.resolve();

/**
 * Enough shape-checking that a corrupt-but-parseable file cannot throw on
 * every request until someone hand-repairs it: feeds must be objects with a
 * string id and numeric limits, state (when present) an object.
 */
function validStoreShape(parsed: unknown): parsed is Store {
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return false;
  const store = parsed as Partial<Store>;
  if (!Array.isArray(store.feeds)) return false;
  for (const feed of store.feeds) {
    if (!feed || typeof feed !== "object") return false;
    if (typeof (feed as { id?: unknown }).id !== "string") return false;
    const limits = (feed as { limits?: unknown }).limits;
    if (!limits || typeof limits !== "object") return false;
  }
  if (store.state !== undefined && (typeof store.state !== "object" || store.state === null)) {
    return false;
  }
  return true;
}

/**
 * A file that was read but cannot be used is copied aside before defaults
 * replace it — custom feeds should survive as a .corrupt file the user can
 * recover from, never be silently destroyed. If the copy cannot be written this
 * throws, so the defaults never overwrite the only copy.
 */
async function backupCorrupt(raw: string) {
  const backup = `${storePath()}.corrupt-${Date.now()}`;
  await writeFile(backup, raw, { mode: 0o600 });
  console.error(`store.json was unreadable — saved the old file to ${backup}`);
}

/**
 * Null means "start from defaults": no file yet, or a damaged one that is now
 * backed up. A read that fails for any other reason (locked, permissions, disk
 * error) says nothing about the contents, so it throws: the request fails, the
 * file stays as it is, and the next request tries again.
 */
async function loadFromDisk(): Promise<Store | null> {
  let raw: string;
  try {
    raw = await readFile(storePath(), "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === "ENOENT") return null;
    throw err;
  }
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(raw);
  } catch {
    // Not JSON: falls through to the backup below.
  }
  if (validStoreShape(parsed)) return parsed;
  await backupCorrupt(raw);
  return null;
}

let savedAt: number | null = null;
let saveFailed = false;
export const storageHealth = () => ({ savedAt, saveFailed });

async function persist(store: Store) {
  try {
    await save(store);
    savedAt = Date.now();
    saveFailed = false;
  } catch (error) {
    saveFailed = true;
    throw error;
  }
}

async function save(store: Store) {
  await mkdir(dataDir(), { recursive: true });
  const tmpPath = `${storePath()}.tmp`;
  await writeFile(tmpPath, JSON.stringify(store, null, 2), { mode: 0o600 });
  await rename(tmpPath, storePath());
}

function enqueue<T>(op: () => Promise<T>): Promise<T> {
  const result = chain.then(op, op);
  chain = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}

async function readThrough(): Promise<Store> {
  if (!memory) {
    const loaded = await loadFromDisk();
    const initial = loaded ? migrateStore(loaded) : createDefaultStore();
    if (initial !== loaded) await persist(initial);
    memory = initial;
  }
  memory = tickStore(memory, Date.now());
  return memory;
}

export function readStore(): Promise<Store> {
  return enqueue(readThrough);
}

export function writeStore(mutator: (store: Store) => Store): Promise<Store> {
  return enqueue(async () => {
    const current = await readThrough();
    const candidate = tickStore(mutator(structuredClone(current)), Date.now());
    await persist(candidate);
    memory = candidate;
    return memory;
  });
}
