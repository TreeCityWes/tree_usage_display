#!/usr/bin/env node
// Builds the firmware and drops the merged factory image + a version manifest
// into public/firmware/, where `npm run flash` (and CI) pick it up.
// Binaries are gitignored — this is a local/CI artifact, not a committed file.
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { buildFirmware, bundleDir, factoryBinName, findPio, firmwareDir } from "./pio-util.mjs";

const pio = findPio();
if (!pio) {
  console.error("PlatformIO not found. Install it with: pip install platformio");
  console.error("(or set PLATFORMIO_EXE to the pio executable)");
  process.exit(1);
}

if (!buildFirmware(pio)) {
  console.error("Firmware build failed — see the PlatformIO output above.");
  process.exit(1);
}

const built = path.join(firmwareDir, ".pio", "build", "cyd", factoryBinName);
mkdirSync(bundleDir, { recursive: true });
const target = path.join(bundleDir, factoryBinName);
copyFileSync(built, target);

// The app-only image is what /config -> FIRMWARE UPDATE takes (the factory
// image also carries the bootloader and partition table, which OTA cannot write).
const appBin = path.join(firmwareDir, ".pio", "build", "cyd", "firmware.bin");
const appTarget = path.join(bundleDir, "usage-monitor-app.bin");
copyFileSync(appBin, appTarget);

const bytes = readFileSync(target);
const manifest = {
  env: "cyd",
  file: factoryBinName,
  size: statSync(target).size,
  sha256: createHash("sha256").update(bytes).digest("hex"),
  builtAt: new Date().toISOString(),
};
writeFileSync(path.join(bundleDir, "version.json"), JSON.stringify(manifest, null, 2) + "\n");

console.log(`Bundled ${factoryBinName} (${(manifest.size / 1024 / 1024).toFixed(2)} MB) → public/firmware/`);
console.log(`sha256 ${manifest.sha256}`);
console.log(`App image for the web updater: public/firmware/usage-monitor-app.bin (${(statSync(appTarget).size / 1024).toFixed(0)} KB)`);
