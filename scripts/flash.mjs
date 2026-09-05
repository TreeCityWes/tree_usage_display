#!/usr/bin/env node
// Zero-config local flasher for the ESP32-2432S029 display.
//
//   npm run flash                  auto-detect port, use the prebuilt image
//   npm run flash -- --port COM4   pick the serial port explicitly
//   npm run flash -- --image x.bin flash a specific merged image
//   npm run flash -- --dry-run     print the esptool command without flashing
//
// Flashes the merged factory image (bootloader + partition table + app) at
// offset 0x0, so it always brings a board to a known-good state — including
// the OTA partition layout. After this one USB flash, updates go over the air.
import { spawnSync } from "node:child_process";
import {
  buildFirmware,
  findEsptool,
  findFactoryImage,
  findPio,
  listSerialPorts,
  pythonEnv,
} from "./pio-util.mjs";

function arg(name) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}
const dryRun = process.argv.includes("--dry-run");

function fail(lines) {
  for (const line of lines) console.error(line);
  process.exit(1);
}

// 1. The image.
let image = arg("--image") ?? findFactoryImage();
if (!image) {
  const pio = findPio();
  if (pio) {
    console.log("No prebuilt image found — building the firmware with PlatformIO...");
    if (!buildFirmware(pio)) fail(["", "Firmware build failed — see the PlatformIO output above."]);
    image = findFactoryImage();
  }
}
if (!image) {
  fail([
    "No firmware image found.",
    "",
    "Either of these produces one:",
    "  npm run firmware:bundle          (needs PlatformIO: pip install platformio)",
    "  download firmware.factory.bin from a release into public/firmware/",
  ]);
}

// 2. esptool.
const esptool = findEsptool();
if (!esptool) {
  fail([
    "esptool is not installed (it's the standard Espressif flasher, ~2 MB).",
    "",
    "Install it with:",
    "  pip install esptool",
    "then run npm run flash again.",
  ]);
}

// 3. The serial port.
let port = arg("--port");
if (!port) {
  const ports = listSerialPorts();
  // Windows names mention the chip; Linux nodes are already ttyUSB*/ttyACM*.
  const usbSerial = ports.filter((p) => /CH340|CP210|USB|ACM/i.test(p.name ?? ""));
  if (usbSerial.length === 1) {
    port = usbSerial[0].id;
    console.log(`Using serial port ${port} (${usbSerial[0].name}).`);
  } else if (ports.length > 0) {
    console.log("Serial ports found:");
    for (const p of ports) console.log(`  ${p.id}  ${p.name}`);
    console.log("Letting esptool probe them; pass --port to pick one explicitly.");
  } else {
    console.log("No serial port picked — esptool will probe. Pass --port if it guesses wrong.");
  }
}

// 4. Instructions FIRST — this board does not auto-enter download mode.
console.log(`
================================================================
 Flashing ${image}
================================================================
 The CYD's CH340 cannot reset the ESP32 into download mode by
 itself. As soon as the flasher starts "Connecting...":

   1. HOLD the BOOT button (right of the USB-C port)
   2. TAP the RST button while still holding BOOT
   3. KEEP HOLDING until it prints "Connected", then release

 If it fails, two known gotchas:
   - "Wrong boot mode detected (0x13)": the BOOT dance above
     didn't take — try again, holding BOOT before "Connecting".
   - "A serial exception error occurred: Write timeout": the
     CH340 driver is wedged — unplug the USB-C cable, plug it
     back in, and rerun npm run flash.
================================================================
`);

const flashArgs = [
  ...esptool.slice(1),
  "--chip",
  "esp32",
  ...(port ? ["--port", port] : []),
  "--baud",
  "115200",
  "--before",
  "default-reset",
  "--after",
  "hard-reset",
  "write-flash",
  "--flash-mode",
  "dio",
  "--flash-freq",
  "40m",
  "--flash-size",
  "4MB",
  "0x0",
  image,
];

if (dryRun) {
  console.log("Dry run — would execute:");
  console.log(`  ${esptool[0]} ${flashArgs.join(" ")}`);
  process.exit(0);
}

const res = spawnSync(esptool[0], flashArgs, { stdio: "inherit", env: pythonEnv() });
if (res.status !== 0) {
  fail([
    "",
    "Flash failed. The usual fixes:",
    "  - Hold BOOT + tap RST during \"Connecting...\" (wrong boot mode 0x13)",
    "  - Unplug/replug the USB-C cable (CH340 write timeout)",
    "  - Pass the right port: npm run flash -- --port COM4",
  ]);
}

console.log(`
Flash complete. The display reboots on its own.
Next: join the USAGE-MONITOR-XXXX Wi-Fi it broadcasts and the captive
portal walks you through Wi-Fi + server setup. Full details: firmware/README.md
`);
