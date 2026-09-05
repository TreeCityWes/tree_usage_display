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

/** Finds a PlatformIO executable: PLATFORMIO_EXE, PATH, or the default penv install. */
export function findPio() {
  const candidates = [
    process.env.PLATFORMIO_EXE,
    "pio",
    path.join(os.homedir(), ".platformio", "penv", "Scripts", "pio.exe"),
    path.join(os.homedir(), ".platformio", "penv", "bin", "pio"),
  ].filter(Boolean);
  for (const cmd of candidates) {
    if (cmd !== "pio" && !existsSync(cmd)) continue;
    if (runsOk(cmd, ["--version"])) return cmd;
  }
  return null;
}

/** Finds a Python that can run esptool as a module; returns the interpreter argv prefix. */
export function findEsptool() {
  for (const python of [["python"], ["python3"], ["py", "-3"]]) {
    if (runsOk([...python, "-m", "esptool", "version"][0], [...python.slice(1), "-m", "esptool", "version"])) {
      return [...python, "-m", "esptool"];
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

/** Builds the cyd environment; returns true on success. */
export function buildFirmware(pio) {
  const res = spawnSync(pio, ["run", "-e", "cyd", "-d", firmwareDir], {
    stdio: "inherit",
    env: pythonEnv(),
  });
  return res.status === 0;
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
