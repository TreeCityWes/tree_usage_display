import { createHash, createHmac } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { APP_SLOT_BYTES, FIRMWARE_BOARD } from "@/lib/firmware-limits";

/**
 * Web firmware updater, server side.
 *
 * 1. An admin uploads the app image (.bin). validateFirmwareImage() checks it
 *    is a complete ESP32 app image for this board and project before anything
 *    is stored.
 * 2. The admin "arms" it with the board's OTA password. The server keeps only
 *    HMAC-SHA256(otaPassword, "usage-monitor-fw|<sha256>|<size>") — never the
 *    password itself.
 * 3. Devices see the offer in their /api/device payload, recompute the HMAC
 *    with their own OTA password, and refuse the image if it does not match.
 *    Someone who can spoof the server on the LAN still cannot push firmware
 *    without the OTA password.
 */

export const FW_MARKER_PREFIX = "USAGE-MONITOR-FW|";
const ESP_IMAGE_MAGIC = 0xe9;
const APP_DESC_MAGIC = 0xabcd5432;
const ESP32_CHIP_ID = 0x0000;
const HEADER_BYTES = 24;
const SEGMENT_HEADER_BYTES = 8;
const MAX_SEGMENTS = 16;

export type FirmwareCheck = { label: string; ok: boolean; detail?: string };

export type FirmwareInfo = {
  size: number;
  /** SHA-256 of the whole file — what the device checks after downloading. */
  sha256: string;
  /** The image's own appended SHA-256 — what a running board reports as its build. */
  digest: string;
  version: string;
  built: string;
  board: string;
};

export type FirmwareValidation =
  | { ok: true; info: FirmwareInfo; checks: FirmwareCheck[] }
  | { ok: false; error: string; checks: FirmwareCheck[] };

function fail(checks: FirmwareCheck[], label: string, error: string): FirmwareValidation {
  checks.push({ label, ok: false, detail: error });
  return { ok: false, error, checks };
}

/**
 * Walks the ESP-IDF image format: header, segments, XOR checksum, appended
 * SHA-256, then looks for this firmware's build marker. Any failure stops
 * the upload, with a reason the UI shows next to the failed check.
 */
export function validateFirmwareImage(buf: Buffer): FirmwareValidation {
  const checks: FirmwareCheck[] = [];

  if (buf.length < HEADER_BYTES + SEGMENT_HEADER_BYTES + 16) {
    return fail(checks, "ESP32 firmware image", "The file is too small to be a firmware image.");
  }
  if (buf.length > APP_SLOT_BYTES) {
    return fail(
      checks,
      "Fits the device's update slot",
      `The file is ${buf.length} bytes; the update slot holds ${APP_SLOT_BYTES}.`,
    );
  }
  checks.push({
    label: "Fits the device's update slot",
    ok: true,
    detail: `${(buf.length / 1024).toFixed(0)} KB of ${(APP_SLOT_BYTES / 1024).toFixed(0)} KB`,
  });

  if (buf[0] !== ESP_IMAGE_MAGIC) {
    const factory = buf.length > 0x1000 + HEADER_BYTES && buf[0x1000] === ESP_IMAGE_MAGIC;
    return fail(
      checks,
      "ESP32 firmware image",
      factory
        ? "This is the full factory image (bootloader + partition table + app), which is only for USB flashing. Pick the app-only image: public/firmware/usage-monitor-app.bin or firmware/.pio/build/cyd/firmware.bin."
        : "Not an ESP32 firmware image (wrong first byte).",
    );
  }
  const chipId = buf.readUInt16LE(12);
  if (chipId !== ESP32_CHIP_ID) {
    return fail(
      checks,
      "ESP32 firmware image",
      `Built for a different ESP32 chip (chip id ${chipId}); this board is a classic ESP32.`,
    );
  }
  checks.push({ label: "ESP32 firmware image", ok: true });

  const segments = buf[1];
  if (segments === 0 || segments > MAX_SEGMENTS) {
    return fail(checks, "Complete and undamaged", `Implausible segment count (${segments}).`);
  }
  let offset = HEADER_BYTES;
  let checksum = 0xef;
  for (let i = 0; i < segments; i += 1) {
    if (offset + SEGMENT_HEADER_BYTES > buf.length) {
      return fail(checks, "Complete and undamaged", "The file ends in the middle of the image (truncated download?).");
    }
    const length = buf.readUInt32LE(offset + 4);
    const start = offset + SEGMENT_HEADER_BYTES;
    if (start + length > buf.length) {
      return fail(checks, "Complete and undamaged", "The file ends in the middle of the image (truncated download?).");
    }
    for (let j = start; j < start + length; j += 1) checksum ^= buf[j];
    offset = start + length;
  }
  // The checksum byte sits at the end of a 16-byte aligned block.
  const checksumAt = offset + (15 - (offset % 16));
  if (checksumAt >= buf.length || buf[checksumAt] !== checksum) {
    return fail(checks, "Complete and undamaged", "Checksum mismatch: the file is damaged.");
  }
  let end = checksumAt + 1;
  if (buf[23] !== 1) {
    return fail(
      checks,
      "Complete and undamaged",
      "The image carries no SHA-256 (it was not built by this project's PlatformIO setup).",
    );
  }
  if (end + 32 > buf.length) {
    return fail(checks, "Complete and undamaged", "The file ends before the image's SHA-256 (truncated).");
  }
  const computed = createHash("sha256").update(buf.subarray(0, end)).digest();
  const appended = buf.subarray(end, end + 32);
  if (!computed.equals(appended)) {
    return fail(checks, "Complete and undamaged", "SHA-256 mismatch: the file is damaged.");
  }
  end += 32;
  if (buf.subarray(end).some((byte) => byte !== 0xff && byte !== 0x00)) {
    return fail(checks, "Complete and undamaged", "Unexpected data after the end of the image.");
  }
  checks.push({ label: "Complete and undamaged", ok: true, detail: "checksum and SHA-256 verified" });

  // An application image starts its first segment with the ESP-IDF app
  // descriptor; a bootloader or partition table does not.
  if (buf.readUInt32LE(HEADER_BYTES + SEGMENT_HEADER_BYTES) !== APP_DESC_MAGIC) {
    return fail(checks, "Application image", "This is not an application image (bootloader or data?).");
  }
  checks.push({ label: "Application image", ok: true });

  const markerAt = buf.indexOf(FW_MARKER_PREFIX, 0, "latin1");
  if (markerAt < 0) {
    return fail(
      checks,
      "Usage Monitor firmware for this board",
      "No Usage Monitor build marker found. Either this is other firmware, or a build older than the web updater; flash that once over USB.",
    );
  }
  const markerEnd = buf.indexOf(0, markerAt);
  const marker = buf.subarray(markerAt, markerEnd < 0 ? markerAt + 128 : Math.min(markerEnd, markerAt + 128)).toString("latin1");
  const [, board = "", version = "", built = "", distribution] = marker.split("|");
  if (board !== FIRMWARE_BOARD) {
    return fail(
      checks,
      "Usage Monitor firmware for this board",
      `Built for "${board || "unknown"}", not this board (${FIRMWARE_BOARD}).`,
    );
  }
  // This is a build safety interlock, not a signature. Admins must still trust the source.
  if (distribution !== "portal-v1") {
    return fail(checks, "Portal provisioning", "Private or older build. Use a clean portal-provisioned app image (0.8.1 or newer). Personalized images are USB only.");
  }
  checks.push({ label: "Usage Monitor firmware for this board", ok: true, detail: `version ${version}` });

  return {
    ok: true,
    checks,
    info: {
      size: buf.length,
      sha256: createHash("sha256").update(buf).digest("hex"),
      digest: appended.toString("hex"),
      version: version.slice(0, 32),
      built: built.slice(0, 32),
      board,
    },
  };
}

/** What the device recomputes with its own OTA password. Lowercase hex. */
export function firmwareTag(otaPassword: string, sha256: string, size: number): string {
  return createHmac("sha256", Buffer.from(otaPassword, "utf8"))
    .update(`usage-monitor-fw|${sha256}|${size}`)
    .digest("hex");
}

// ---- storage ---------------------------------------------------------------

export type StagedFirmware = {
  info: FirmwareInfo;
  uploadedAt: number;
  portalOnly?: true;
  /** Present once armed: the HMAC tag, never the OTA password. */
  armed?: { tag: string; at: number };
};

function firmwareDir(): string {
  return path.join(process.env.STORE_DIR || path.join(process.cwd(), "data"), "firmware");
}
const binPath = () => path.join(firmwareDir(), "staged.bin");
const metaPath = () => path.join(firmwareDir(), "staged.json");

async function writeAtomic(file: string, data: Buffer | string) {
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, data, { mode: 0o600 });
  await rename(tmp, file);
}

export async function readStaged(): Promise<StagedFirmware | null> {
  try {
    const meta = JSON.parse(await readFile(metaPath(), "utf8")) as StagedFirmware;
    return meta?.info?.sha256 && meta.portalOnly === true ? meta : null;
  } catch {
    return null;
  }
}

/** The staged bytes, re-checked against the recorded hash so a damaged file is never served. */
export async function readStagedImage(staged: StagedFirmware): Promise<Buffer | null> {
  try {
    const bytes = await readFile(binPath());
    const sha = createHash("sha256").update(bytes).digest("hex");
    return sha === staged.info.sha256 ? bytes : null;
  } catch {
    return null;
  }
}

// Serialise across Next route bundles within the single writer process.
const LOCK = Symbol.for("usage-monitor.firmware-writes");
function exclusive<T>(work: () => Promise<T>): Promise<T> {
  const shared = globalThis as typeof globalThis & { [LOCK]?: Promise<void> };
  const task = (shared[LOCK] ?? Promise.resolve()).then(work);
  shared[LOCK] = task.then(() => {}, () => {});
  return task;
}

export function stageFirmware(bytes: Buffer, info: FirmwareInfo) {
  return exclusive(() => stage(bytes, info));
}

async function stage(bytes: Buffer, info: FirmwareInfo) {
  await mkdir(firmwareDir(), { recursive: true });
  // Drop the old metadata first so a crash mid-write never pairs old meta with new bytes.
  await rm(metaPath(), { force: true });
  await writeAtomic(binPath(), bytes);
  const staged: StagedFirmware = { info, uploadedAt: Date.now(), portalOnly: true };
  await writeAtomic(metaPath(), JSON.stringify(staged, null, 2));
  return staged;
}

export function armFirmware(expected: string, otaPassword: string) {
  return exclusive(async () => {
    const staged = await readStaged();
    if (!staged || staged.info.sha256 !== expected || !(await readStagedImage(staged))) return false;
    await arm(staged, otaPassword);
    return true;
  });
}

async function arm(staged: StagedFirmware, otaPassword: string) {
  const armed: StagedFirmware = {
    ...staged,
    armed: { tag: firmwareTag(otaPassword, staged.info.sha256, staged.info.size), at: Date.now() },
  };
  await writeAtomic(metaPath(), JSON.stringify(armed, null, 2));
  return armed;
}

export function clearFirmware(): Promise<void> {
  return exclusive(async () => {
    await rm(metaPath(), { force: true });
    await rm(binPath(), { force: true });
  });
}

// ---- device reports --------------------------------------------------------

export type DeviceFirmwareReport = {
  id: string;
  version: string;
  digest: string;
  /** Last update outcome the device reported ("ok", "err:auth", ...). */
  result?: string;
  seenAt: number;
};

const REPORTS = Symbol.for("usage-monitor.fw-reports");
const MAX_DEVICES = 16;

function reports(): Map<string, DeviceFirmwareReport> {
  const holder = globalThis as unknown as Record<symbol, Map<string, DeviceFirmwareReport> | undefined>;
  return (holder[REPORTS] ??= new Map());
}

const ID_RE = /^[a-z0-9-]{1,32}$/;
const VERSION_RE = /^[\w.+-]{1,32}$/;
const DIGEST_RE = /^[0-9a-f]{64}$/;
const RESULT_RE = /^[\w:. -]{1,48}$/;

/**
 * Records what a polling device says it is running (headers X-Fw-Id,
 * X-Fw-Version, X-Fw-Digest, X-Fw-Result). Returns its running digest so the
 * caller can skip offering an image the device already runs. Old firmware
 * sends none of these and is simply not tracked.
 */
export function noteDeviceReport(request: Request): string | null {
  const id = request.headers.get("x-fw-id") ?? "";
  const version = request.headers.get("x-fw-version") ?? "";
  const digest = (request.headers.get("x-fw-digest") ?? "").toLowerCase();
  const result = request.headers.get("x-fw-result") ?? "";
  if (!ID_RE.test(id)) return DIGEST_RE.test(digest) ? digest : null;
  const map = reports();
  const prev = map.get(id);
  map.delete(id); // re-insert so the map stays in most-recent order
  map.set(id, {
    id,
    version: VERSION_RE.test(version) ? version : "?",
    digest: DIGEST_RE.test(digest) ? digest : "",
    result: RESULT_RE.test(result) ? result : prev?.result,
    seenAt: Date.now(),
  });
  while (map.size > MAX_DEVICES) map.delete(map.keys().next().value as string);
  return DIGEST_RE.test(digest) ? digest : null;
}

export function deviceReports(): DeviceFirmwareReport[] {
  return [...reports().values()].reverse();
}

/** The `fw` block for /api/device, or undefined when there is nothing to offer this device. */
export function firmwareOffer(staged: StagedFirmware | null, runningDigest: string | null) {
  if (!staged?.armed) return undefined;
  if (runningDigest && runningDigest === staged.info.digest) return undefined;
  return {
    s: staged.info.sha256,
    d: staged.info.digest,
    n: staged.info.size,
    t: staged.armed.tag,
    v: staged.info.version,
  };
}

/** Status for the /config panel. */
export async function firmwareStatus() {
  const staged = await readStaged();
  return {
    slotBytes: APP_SLOT_BYTES,
    staged: staged
      ? {
          ...staged.info,
          uploadedAt: staged.uploadedAt,
          armed: Boolean(staged.armed),
          armedAt: staged.armed?.at ?? null,
        }
      : null,
    devices: deviceReports(),
  };
}
