#!/usr/bin/env node
// Packs the companion server for an old Android phone (Termux).
//
// Next.js has no native build tools for Android, so the app is built here
// (standalone output: server.js plus only the modules it needs) and the phone
// just runs it with Node. Output: dist/usage-monitor-phone.tar.gz.
//
//   npm run phone:bundle
//   # copy the .tar.gz to the phone, then in Termux:
//   tar xzf usage-monitor-phone.tar.gz && sh usage-monitor/start.sh
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { APP_IMAGE, findForbidden, REPORTER, STANDALONE_KEEP } from "./bundle-scan.mjs";
import { repoRoot } from "./pio-util.mjs";

const distDir = path.join(repoRoot, "dist");
const stageRoot = path.join(distDir, "phone");
const appDir = path.join(stageRoot, "usage-monitor");
const archive = path.join(distDir, "usage-monitor-phone.tar.gz");
const archiveTmp = `${archive}.partial`;

// An old archive must never pass for this run's output: it goes before anything else, and the new one only
// takes its name after the scan and tar both succeed.
rmSync(archive, { force: true });
rmSync(archiveTmp, { force: true });
mkdirSync(distDir, { recursive: true });

function run(cmd, args, env = {}, cwd = repoRoot) {
  const result = spawnSync(cmd, args, { cwd, stdio: "inherit", env: { ...process.env, ...env } });
  if (result.status !== 0) {
    console.error(`\n${cmd} ${args.join(" ")} failed.`);
    process.exit(result.status ?? 1);
  }
}

console.log("Building the standalone server…");
run(process.execPath, [path.join(repoRoot, "node_modules", "next", "dist", "bin", "next"), "build"], {
  NEXT_OUTPUT: "standalone",
});

const standalone = path.join(repoRoot, ".next", "standalone");
if (!existsSync(path.join(standalone, "server.js"))) {
  console.error("No .next/standalone/server.js after the build.");
  process.exit(1);
}

rmSync(stageRoot, { recursive: true, force: true });
mkdirSync(appDir, { recursive: true });
// Copy only what `node server.js` needs. The tracer can pull loose repo files into the standalone
// folder (a dynamic path once dragged in backups/, an old dist/ and a CYD flash dump holding Wi-Fi
// credentials), so nothing outside this allowlist ships.
for (const name of STANDALONE_KEEP) {
  const src = path.join(standalone, name);
  if (!existsSync(src)) {
    console.error(`No .next/standalone/${name} after the build; refusing to pack a bundle that cannot start.`);
    process.exit(1);
  }
  cpSync(src, path.join(appDir, name), { recursive: true });
}
const dropped = readdirSync(standalone).filter((name) => !STANDALONE_KEEP.includes(name));
if (dropped.length) console.log(`Left out of the bundle (traced, not needed): ${dropped.join(", ")}`);
// Build leftovers that can carry cached responses or a nested copy of the tree.
for (const name of ["cache", "standalone"]) rmSync(path.join(appDir, ".next", name), { recursive: true, force: true });

// The tracer misses Next runtimes that the server chunks load by name (Next 16.4: every API route failed with
// "Cannot find module next/dist/compiled/next-server/app-route-turbo.runtime.prod.js", pages still served).
// Copy each one the built chunks name from this repo's own next package, so the bundle starts complete.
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
const added = [];
for (const name of runtimesNamed(path.join(appDir, ".next", "server"))) {
  const dest = path.join(appDir, ...RUNTIME_DIR, name);
  if (existsSync(dest)) continue;
  const src = path.join(repoRoot, ...RUNTIME_DIR, name);
  if (!existsSync(src)) {
    console.error(`The build loads ${name}, which neither the trace nor node_modules/next has; refusing to pack.`);
    process.exit(1);
  }
  cpSync(src, dest);
  added.push(name);
}
if (added.length) console.log(`Added Next runtimes the trace missed: ${added.join(", ")}`);
// server.js serves these itself once they sit next to it.
cpSync(path.join(repoRoot, ".next", "static"), path.join(appDir, ".next", "static"), { recursive: true });
// public/ by allowlist: the icons, the reporter for other computers, and the app image for the web updater (the factory image is USB-only).
cpSync(path.join(repoRoot, "public", "icons"), path.join(appDir, "public", "icons"), { recursive: true });
cpSync(path.join(repoRoot, "scripts", "reporter.mjs"), path.join(appDir, ...REPORTER.split("/")));
const appImage = path.join(repoRoot, ...APP_IMAGE.split("/"));
if (existsSync(path.join(repoRoot, "firmware", "include", "secrets.h"))) {
  // A filled-in secrets.h compiles the Wi-Fi and OTA passwords into the image (flasher-site.mjs refuses too).
  console.warn("firmware/include/secrets.h exists, so the local app image may hold credentials: leaving it out.");
} else if (existsSync(appImage)) {
  mkdirSync(path.join(appDir, "public", "firmware"), { recursive: true });
  cpSync(appImage, path.join(appDir, ...APP_IMAGE.split("/")));
}

// sharp is Next's image optimizer, unused here (no next/image), and its
// prebuilt binaries are for this PC's OS. Drop it so nothing platform-specific
// travels to the phone.
for (const mod of ["sharp", "@img"]) {
  rmSync(path.join(appDir, "node_modules", mod), { recursive: true, force: true });
}
// Never ship local state, even if a build tool copied it.
for (const name of ["data", ".env", ".env.local"]) {
  rmSync(path.join(appDir, name), { recursive: true, force: true });
}

const startSh = `#!/bin/sh
# Starts the Usage Monitor server on this phone (Termux).
# Data (settings, keys, admin password) lives in $STORE_DIR, outside this
# folder, so unpacking a newer bundle keeps it.
cd "$(dirname "$0")"
command -v termux-wake-lock >/dev/null 2>&1 && termux-wake-lock
export NODE_ENV=production
export HOSTNAME="\${HOSTNAME_BIND:-0.0.0.0}"
export PORT="\${PORT:-43127}"
export STORE_DIR="\${STORE_DIR:-$HOME/usage-monitor-data}"
mkdir -p "$STORE_DIR"
[ -f "$STORE_DIR/.env" ] && set -a && . "$STORE_DIR/.env" && set +a
echo "Usage Monitor: http://localhost:$PORT  (display: /display, data in $STORE_DIR)"
exec node server.js
`;
writeFileSync(path.join(appDir, "start.sh"), startSh.replace(/\r\n/g, "\n"));
try {
  chmodSync(path.join(appDir, "start.sh"), 0o755);
} catch {
  // Windows: tar records no exec bit; the docs say `sh start.sh`.
}

writeFileSync(
  path.join(appDir, "PHONE.txt"),
  [
    "Usage Monitor on an old Android phone",
    "",
    "1. Install Termux from F-Droid (not the Play Store build).",
    "2. In Termux: pkg update && pkg install nodejs-lts",
    "   termux-setup-storage   (allow it; then copy the bundle in: cp ~/storage/downloads/usage-monitor-phone.tar.gz ~)",
    "3. tar xzf usage-monitor-phone.tar.gz",
    "4. sh usage-monitor/start.sh",
    "5. Open http://localhost:43127 in Chrome on the phone. The first-run setup code is printed in Termux.",
    "6. Open http://localhost:43127/display for the full-screen display. Chrome menu > Add to Home screen",
    "   turns it into an icon that opens full screen. It keeps the screen on while it is open.",
    "",
    "Optional environment variables go in ~/usage-monitor-data/.env (one KEY=value per line).",
    "Android settings: turn off battery optimisation for Termux, and keep the phone on its charger.",
    "",
  ].join("\n"),
);

// Last gate before packing (scripts/bundle-scan.mjs): local state, credentials, flash dumps, repo sources.
const forbidden = findForbidden(appDir);
if (forbidden.length) {
  console.error(`\nRefusing to pack: these must not ship:\n  ${forbidden.join("\n  ")}`);
  rmSync(stageRoot, { recursive: true, force: true });
  process.exit(1);
}

// Relative paths: Git Bash's GNU tar reads "C:\..." as a remote host. Pack under a temporary name and rename,
// so a failed tar never leaves a half-written file at the advertised path.
run("tar", ["-czf", path.basename(archiveTmp), "-C", "phone", "usage-monitor"], {}, distDir);
renameSync(archiveTmp, archive);

function sizeOf(dir) {
  let total = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    total += entry.isDirectory() ? sizeOf(full) : statSync(full).size;
  }
  return total;
}
console.log(
  `\nPhone bundle: dist/usage-monitor-phone.tar.gz (${(statSync(archive).size / 1024 / 1024).toFixed(1)} MB, ` +
    `${(sizeOf(appDir) / 1024 / 1024).toFixed(1)} MB unpacked)`,
);
console.log("Copy it to the phone and follow usage-monitor/PHONE.txt.");
