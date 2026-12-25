#!/usr/bin/env node
// Completes a standalone build. Next's tracer misses runtimes that the server chunks load by name (Next 16.4: every
// API route failed with "Cannot find module next/dist/compiled/next-server/app-route-turbo.runtime.prod.js", while
// pages were still served). This copies each one the built chunks name from the installed next package.
//
//   NEXT_OUTPUT=standalone npm run build && node scripts/standalone-runtimes.mjs
//
// The Dockerfile runs it on .next/standalone; phone-bundle.mjs calls it on its staging folder.
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const RUNTIME_DIR = ["node_modules", "next", "dist", "compiled", "next-server"];
const RUNTIME_REF = /next\/dist\/compiled\/next-server\/([\w.-]+\.runtime\.prod\.js)/g;

function runtimesNamed(dir, found = new Set()) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) runtimesNamed(full, found);
    else if (entry.name.endsWith(".js")) for (const m of readFileSync(full, "utf8").matchAll(RUNTIME_REF)) found.add(m[1]);
  }
  return found;
}

/** Copies the missing runtimes into `appDir` and returns their names. Throws when one is not installed either. */
export function addMissingRuntimes(appDir, repoRoot) {
  const added = [];
  for (const name of runtimesNamed(path.join(appDir, ".next", "server"))) {
    const dest = path.join(appDir, ...RUNTIME_DIR, name);
    if (existsSync(dest)) continue;
    const src = path.join(repoRoot, ...RUNTIME_DIR, name);
    if (!existsSync(src)) throw new Error(`The build loads ${name}, which neither the trace nor node_modules/next has.`);
    mkdirSync(path.dirname(dest), { recursive: true });
    copyFileSync(src, dest);
    added.push(name);
  }
  return added;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const added = addMissingRuntimes(path.join(repoRoot, ".next", "standalone"), repoRoot);
  console.log(added.length ? `Added Next runtimes the trace missed: ${added.join(", ")}` : "The trace missed no Next runtimes.");
}
