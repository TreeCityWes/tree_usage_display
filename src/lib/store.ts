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
 * A file that exists but cannot be used is renamed aside before defaults
 * replace it — custom feeds should survive as a .corrupt file the user can
 * recover from, never be silently destroyed.
 */
async function backupCorrupt(raw: string | null) {
  if (raw === null) return;
  try {
    const backup = `${storePath()}.corrupt-${Date.now()}`;
    await writeFile(backup, raw);
    console.error(`store.json was unreadable — saved the old file to ${backup}`);
  } catch {
    // Backing up is best-effort; the server still has to boot.
  }
}

async function loadFromDisk(): Promise<Store | null> {
  let raw: string | null = null;
  try {
    raw = await readFile(storePath(), "utf8");
    const parsed = JSON.parse(raw) as unknown;
    if (!validStoreShape(parsed)) {
      await backupCorrupt(raw);
      return null;
    }
    return parsed;
  } catch (err) {
    // Missing file is the normal first boot; anything else gets preserved.
    if ((err as NodeJS.ErrnoException)?.code !== "ENOENT") await backupCorrupt(raw);
    return null;
  }
}

async function persist(store: Store) {
  await mkdir(dataDir(), { recursive: true });
  const tmpPath = `${storePath()}.tmp`;
  await writeFile(tmpPath, JSON.stringify(store, null, 2));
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
    memory = loaded ? migrateStore(loaded) : createDefaultStore();
    if (memory !== loaded) await persist(memory);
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
    memory = tickStore(mutator(current), Date.now());
    await persist(memory);
    return memory;
  });
}
