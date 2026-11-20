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
import { chmodSync, cpSync, existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { repoRoot } from "./pio-util.mjs";

const distDir = path.join(repoRoot, "dist");
const stageRoot = path.join(distDir, "phone");
const appDir = path.join(stageRoot, "usage-monitor");
const archive = path.join(distDir, "usage-monitor-phone.tar.gz");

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
cpSync(standalone, appDir, { recursive: true });
// server.js serves these itself once they sit next to it.
cpSync(path.join(repoRoot, ".next", "static"), path.join(appDir, ".next", "static"), { recursive: true });
cpSync(path.join(repoRoot, "public"), path.join(appDir, "public"), {
  recursive: true,
  // Keep the app image (for the web updater); the factory image is USB-only.
  filter: (src) => !/firmware\.factory\.bin$|version\.json$/.test(src),
});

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

rmSync(archive, { force: true });
// Relative paths: Git Bash's GNU tar reads "C:\..." as a remote host.
run("tar", ["-czf", path.basename(archive), "-C", "phone", "usage-monitor"], {}, distDir);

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
