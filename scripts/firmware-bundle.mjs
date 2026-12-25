#!/usr/bin/env node
// Builds the firmware and drops the merged factory image + a version manifest
// into public/firmware/, where `npm run flash` (and CI) pick it up.
// Binaries are gitignored — this is a local/CI artifact, not a committed file.
import { copyFileSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { sha256 } from "./bundle-scan.mjs";
import {
  appBinName,
  buildFirmware,
  bundleDir,
  factoryBinName,
  findPio,
  firmwareDir,
  secretsHeaderExists,
} from "./pio-util.mjs";

const pio = findPio();
if (!pio) {
  console.error("PlatformIO not found. Install it with: pip install platformio");
  console.error("(or set PLATFORMIO_EXE to the pio executable)");
  process.exit(1);
}

// Recompile our own sources every time, so an object built with secrets.h can't be reused after the header is gone.
rmSync(path.join(firmwareDir, ".pio", "build", "cyd", "src"), { recursive: true, force: true });
const headerBefore = secretsHeaderExists();
if (!buildFirmware(pio)) {
  console.error("Firmware build failed — see the PlatformIO output above.");
  process.exit(1);
}

const built = path.join(firmwareDir, ".pio", "build", "cyd", factoryBinName);
mkdirSync(bundleDir, { recursive: true });
// The old record goes first: a half-finished copy must not be vouched for.
rmSync(path.join(bundleDir, "version.json"), { force: true });
const target = path.join(bundleDir, factoryBinName);
copyFileSync(built, target);

// The app-only image is what /config -> FIRMWARE UPDATE takes (the factory
// image also carries the bootloader and partition table, which OTA cannot write).
const appBin = path.join(firmwareDir, ".pio", "build", "cyd", "firmware.bin");
const appTarget = path.join(bundleDir, appBinName);
copyFileSync(appBin, appTarget);

const bytes = readFileSync(target);
const portalOnly = readFileSync(appTarget).includes(Buffer.from("|portal-v1\0"));
const manifest = {
  env: "cyd",
  file: factoryBinName,
  size: statSync(target).size,
  sha256: sha256(bytes),
  // Read by publicImageProblem before an image goes anywhere public.
  secretsHeader: headerBefore || secretsHeaderExists() || !portalOnly,
  images: { [factoryBinName]: sha256(bytes), [appBinName]: sha256(readFileSync(appTarget)) },
  builtAt: new Date().toISOString(),
};
writeFileSync(path.join(bundleDir, "version.json"), JSON.stringify(manifest, null, 2) + "\n");

console.log(`Bundled ${factoryBinName} (${(manifest.size / 1024 / 1024).toFixed(2)} MB) → public/firmware/`);
console.log(`sha256 ${manifest.sha256}`);
if (manifest.secretsHeader) {
  console.warn("Private or unclassified build. Use USB only. Web updates and public packaging require a clean portal build.");
  process.exit(0);
}
console.log(`App image for the web updater: public/firmware/${appBinName} (${(statSync(appTarget).size / 1024).toFixed(0)} KB)`);
