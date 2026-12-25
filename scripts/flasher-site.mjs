#!/usr/bin/env node
// Assembles the browser flasher (flasher/index.html + ESP Web Tools) into
// dist/flasher-site/, ready for GitHub Pages or any static https host.
//
//   npm run firmware:bundle      build the merged factory image first
//   npm run flasher:site         then assemble the site
//   npx serve dist/flasher-site  preview it at http://localhost:3000
//                                (Web Serial works on localhost)
//
// The site serves the merged factory image (bootloader + partitions + app),
// flashed at offset 0, the same image `npm run flash` writes.
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { publicImageProblem, sha256 } from "./bundle-scan.mjs";
import { bundleDir, factoryBinName, firmwareDir, repoRoot, secretsHeaderExists } from "./pio-util.mjs";

function fail(lines) {
  for (const line of lines) console.error(line);
  process.exit(1);
}

// A filled-in secrets.h compiles your Wi-Fi password and OTA password into
// the image. That is fine for your own board, but never for a public page.
// CI builds from a clean checkout, where this file cannot exist.
if (secretsHeaderExists()) {
  fail([
    "firmware/include/secrets.h exists, so the built image may contain your Wi-Fi",
    "and OTA passwords. Refusing to package it for a public flasher page.",
    "Build the public image in CI (the flasher workflow), or move secrets.h",
    "aside, run `npm run firmware:bundle` again, then rerun this script.",
  ]);
}

const image = path.join(bundleDir, factoryBinName);
if (!existsSync(image)) {
  fail([`No ${factoryBinName} in public/firmware/. Run \`npm run firmware:bundle\` first.`]);
}
// The header being gone now does not clear an image that was built while it was there.
const problem = publicImageProblem(bundleDir, factoryBinName);
if (problem) {
  fail([
    `Refusing to publish public/firmware/${factoryBinName}: ${problem}.`,
    "It may contain your Wi-Fi and OTA passwords. Run `npm run firmware:bundle` again without",
    "firmware/include/secrets.h, then rerun this script.",
  ]);
}

// Version and board label come from the firmware source, so the page and the
// device's own "fw" readout always agree.
const mainCpp = readFileSync(path.join(firmwareDir, "src", "main.cpp"), "utf8");
const version = mainCpp.match(/#define FW_VERSION "([^"]+)"/)?.[1] ?? "dev";
const board = mainCpp.match(/#define FW_BOARD "([^"]+)"/)?.[1] ?? "cyd";

const outDir = path.join(repoRoot, "dist", "flasher-site");
rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });

copyFileSync(path.join(repoRoot, "flasher", "index.html"), path.join(outDir, "index.html"));
copyFileSync(path.join(repoRoot, "public", "icons", "icon.svg"), path.join(outDir, "icon.svg"));
copyFileSync(image, path.join(outDir, factoryBinName));

// ESP Web Tools manifest: https://esphome.github.io/esp-web-tools/
// new_install_prompt_erase asks before wiping the board, which also clears
// any saved Wi-Fi settings, so a fresh install starts at the setup portal.
const manifest = {
  name: "Usage Monitor",
  version,
  new_install_prompt_erase: true,
  builds: [
    {
      chipFamily: "ESP32",
      parts: [{ path: factoryBinName, offset: 0 }],
    },
  ],
};
writeFileSync(path.join(outDir, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");

const bytes = readFileSync(image);
const info = {
  version,
  board,
  size: bytes.length,
  sha256: sha256(bytes),
  builtAt: new Date().toISOString(),
  commit: process.env.GITHUB_SHA ?? null,
};
writeFileSync(path.join(outDir, "firmware-info.json"), JSON.stringify(info, null, 2) + "\n");

// GitHub Pages runs Jekyll unless told not to; plain files need no processing.
writeFileSync(path.join(outDir, ".nojekyll"), "");

console.log(`Flasher site ready in dist/flasher-site/ (firmware v${version}, ${(info.size / 1024 / 1024).toFixed(2)} MB)`);
console.log(`sha256 ${info.sha256}`);
console.log("Preview: npx serve dist/flasher-site, then open http://localhost:3000 in Chrome or Edge.");
