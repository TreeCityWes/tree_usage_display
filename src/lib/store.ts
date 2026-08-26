import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { tickStore } from "@/lib/quotas";
import { createDefaultStore, migrateStore } from "@/lib/seed";
import type { Store } from "@/lib/types";

const DEFAULT_DATA_DIR = path.join(process.cwd(), "data");

function dataDir(): string {
  return process.env.STORE_DIR || DEFAULT_DATA_DIR;
}

function storePath(): string {
  return path.join(dataDir(), "store.json");
}

let memory: Store | null = null;
let chain = Promise.resolve();

async function loadFromDisk(): Promise<Store | null> {
  try {
    const raw = await readFile(storePath(), "utf8");
    const parsed = JSON.parse(raw) as Store;
    if (!parsed || !Array.isArray(parsed.feeds)) return null;
    return parsed;
  } catch {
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
