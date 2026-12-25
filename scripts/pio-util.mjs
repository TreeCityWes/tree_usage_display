// Shared helpers for the firmware scripts. Plain Node, no dependencies.
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const firmwareDir = path.join(repoRoot, "firmware");
export const bundleDir = path.join(repoRoot, "public", "firmware");
export const factoryBinName = "firmware.factory.bin";
export const appBinName = "usage-monitor-app.bin";

/** True when a secrets.h is there to be compiled into the next image (see publicImageProblem in bundle-scan.mjs). */
export function secretsHeaderExists() {
  return existsSync(path.join(firmwareDir, "include", "secrets.h"));
}

/** UTF-8 env so esptool/PlatformIO progress bars don't crash on Windows consoles. */
export function pythonEnv() {
  return { ...process.env, PYTHONIOENCODING: "utf-8", PYTHONUTF8: "1" };
}

function runsOk(cmd, args) {
  try {
    const res = spawnSync(cmd, args, { stdio: "ignore", env: pythonEnv(), shell: false });
    return res.status === 0;
  } catch {
    return false;
  }
}

const pythonCommands = [["python"], ["python3"], ["py", "-3"]];

/** Finds PlatformIO on PATH, in its managed environment, or as a Python module. */
export function findPio() {
  const candidates = [
    process.env.PLATFORMIO_EXE,
    "pio",
    path.join(os.homedir(), ".platformio", "penv", "Scripts", "pio.exe"),
    path.join(os.homedir(), ".platformio", "penv", "bin", "pio"),
  ].filter(Boolean);
  for (const cmd of candidates) {
    if (cmd !== "pio" && !existsSync(cmd)) continue;
    if (runsOk(cmd, ["--version"])) return [cmd];
  }
  for (const [python, ...args] of pythonCommands) {
    if (runsOk(python, [...args, "-m", "platformio", "--version"])) {
      return [python, ...args, "-m", "platformio"];
    }
  }
  return null;
}

/** Finds a Python that can run esptool as a module; returns the interpreter argv prefix. */
export function findEsptool() {
  for (const [python, ...args] of pythonCommands) {
    if (runsOk(python, [...args, "-m", "esptool", "version"])) {
      return [python, ...args, "-m", "esptool"];
    }
  }
  return null;
}

/** The prebuilt merged image search order: bundled copy first, then the local pio build. */
export function findFactoryImage() {
  const candidates = [
    path.join(bundleDir, factoryBinName),
    path.join(firmwareDir, ".pio", "build", "cyd", factoryBinName),
  ];
  return candidates.find((candidate) => existsSync(candidate)) ?? null;
}

/** Builds the cyd environment and merges firmware.factory.bin; returns true on success. */
export function buildFirmware([cmd, ...args]) {
  const res = spawnSync(cmd, [...args, "run", "-e", "cyd", "-d", firmwareDir], {
    stdio: "inherit",
    env: pythonEnv(),
  });
  if (res.status !== 0) return false;
  return mergeFactoryImage();
}

/**
 * Merges bootloader + partitions + app into firmware.factory.bin (full-flash image).
 * PlatformIO alone only emits the app slot binary.
 */
export function mergeFactoryImage() {
  const buildDir = path.join(firmwareDir, ".pio", "build", "cyd");
  const bootloader = path.join(buildDir, "bootloader.bin");
  const partitions = path.join(buildDir, "partitions.bin");
  const app = path.join(buildDir, "firmware.bin");
  const out = path.join(buildDir, factoryBinName);
  for (const file of [bootloader, partitions, app]) {
    if (!existsSync(file)) {
      console.error(`Missing build artifact for factory merge: ${file}`);
      return false;
    }
  }
  const esptool = findEsptool();
  if (!esptool) {
    console.error("esptool not found (need python -m esptool) to merge firmware.factory.bin");
    return false;
  }
  const args = [
    ...esptool.slice(1),
    "--chip",
    "esp32",
    "merge_bin",
    "-o",
    out,
    "--flash_mode",
    "dio",
    "--flash_freq",
    "40m",
    "--flash_size",
    "4MB",
    "0x1000",
    bootloader,
    "0x8000",
    partitions,
    "0x10000",
    app,
  ];
  const merge = spawnSync(esptool[0], args, { stdio: "inherit", env: pythonEnv() });
  if (merge.status !== 0) {
    console.error("esptool merge_bin failed");
    return false;
  }
  return existsSync(out);
}

/** Windows COM-port listing (best effort; other platforms return []). */
export function listWindowsComPorts() {
  if (process.platform !== "win32") return [];
  try {
    const res = spawnSync(
      "powershell",
      [
        "-NoProfile",
        "-Command",
        "Get-CimInstance Win32_SerialPort | ForEach-Object { $_.DeviceID + '|' + $_.Name }",
      ],
      { encoding: "utf8" },
    );
    if (res.status !== 0 || !res.stdout) return [];
    return res.stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        const [id, ...name] = line.split("|");
        return { id, name: name.join("|") };
      });
  } catch {
    return [];
  }
}

/** Linux USB-serial devices under /dev/ttyUSB* and /dev/ttyACM*. */
export function listLinuxSerialPorts() {
  if (process.platform !== "linux") return [];
  try {
    return readdirSync("/dev")
      .filter((name) => name.startsWith("ttyUSB") || name.startsWith("ttyACM"))
      .sort()
      .map((name) => ({ id: `/dev/${name}`, name }));
  } catch {
    return [];
  }
}

/** Platform serial-port listing used by the flash script. */
export function listSerialPorts() {
  if (process.platform === "win32") return listWindowsComPorts();
  if (process.platform === "linux") return listLinuxSerialPorts();
  return [];
}
