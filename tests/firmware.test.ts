import { createHash, createHmac } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { firmwareOffer, firmwareTag, validateFirmwareImage, type StagedFirmware } from "@/lib/firmware";
import { APP_SLOT_BYTES, FIRMWARE_BOARD } from "@/lib/firmware-limits";
import { bodySizeCheck, contentTypeOk } from "../src/proxy";

// ---- synthetic ESP32 app images ---------------------------------------------

type ImageOptions = { marker?: string; chipId?: number; hashAppended?: boolean };

/** A minimal but structurally valid ESP-IDF app image: one segment, checksum, appended SHA-256. */
function buildImage({ marker, chipId = 0, hashAppended = true }: ImageOptions = {}): Buffer {
  const text = marker ?? `USAGE-MONITOR-FW|${FIRMWARE_BOARD}|1.2.3|Nov 19 2026 10:00:00|portal-v1`;
  const descriptor = Buffer.alloc(4);
  descriptor.writeUInt32LE(0xabcd5432);
  let data = Buffer.concat([descriptor, Buffer.alloc(28), Buffer.from(text + "\0", "latin1"), Buffer.alloc(64, 0x5a)]);
  if (data.length % 4) data = Buffer.concat([data, Buffer.alloc(4 - (data.length % 4))]);

  const header = Buffer.alloc(24);
  header[0] = 0xe9;
  header[1] = 1;
  header.writeUInt16LE(chipId, 12);
  header[23] = hashAppended ? 1 : 0;
  const segment = Buffer.alloc(8);
  segment.writeUInt32LE(0x3f400020, 0);
  segment.writeUInt32LE(data.length, 4);

  let checksum = 0xef;
  for (const byte of data) checksum ^= byte;
  const body = Buffer.concat([header, segment, data]);
  const padded = Buffer.alloc(body.length + (16 - (body.length % 16)));
  body.copy(padded);
  padded[padded.length - 1] = checksum;
  const sha = createHash("sha256").update(padded).digest();
  return Buffer.concat([padded, sha]);
}

describe("validateFirmwareImage", () => {
  it("accepts a well-formed image and reports its identity", () => {
    const image = buildImage();
    const result = validateFirmwareImage(image);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.info.version).toBe("1.2.3");
    expect(result.info.board).toBe(FIRMWARE_BOARD);
    expect(result.info.built).toBe("Nov 19 2026 10:00:00");
    expect(result.info.size).toBe(image.length);
    expect(result.info.sha256).toBe(createHash("sha256").update(image).digest("hex"));
    expect(result.info.digest).toBe(image.subarray(image.length - 32).toString("hex"));
    expect(result.checks.every((check) => check.ok)).toBe(true);
  });

  it.each(["private", ""])("refuses private and unclassified builds (%s)", (kind) => {
    const marker = `USAGE-MONITOR-FW|${FIRMWARE_BOARD}|1.0|today|${kind}`;
    expect(validateFirmwareImage(buildImage({ marker })).ok).toBe(false);
  });

  it("tolerates flash padding after the image", () => {
    const image = Buffer.concat([buildImage(), Buffer.alloc(32, 0xff)]);
    expect(validateFirmwareImage(image).ok).toBe(true);
  });

  it("explains the factory image instead of just refusing it", () => {
    const factory = Buffer.concat([Buffer.alloc(0x1000, 0xff), buildImage()]);
    const result = validateFirmwareImage(factory);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/factory image/);
  });

  it("rejects images for another chip", () => {
    const result = validateFirmwareImage(buildImage({ chipId: 2 }));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/different ESP32 chip/);
  });

  it("rejects truncated and damaged files", () => {
    const image = buildImage();
    const truncated = validateFirmwareImage(image.subarray(0, image.length - 40));
    expect(truncated.ok).toBe(false);

    const flipped = Buffer.from(image);
    flipped[40] ^= 0x01;
    const damaged = validateFirmwareImage(flipped);
    expect(damaged.ok).toBe(false);
    if (!damaged.ok) expect(damaged.error).toMatch(/Checksum mismatch/);

    const badSha = Buffer.from(image);
    badSha[badSha.length - 1] ^= 0x01;
    const shaResult = validateFirmwareImage(badSha);
    expect(shaResult.ok).toBe(false);
    if (!shaResult.ok) expect(shaResult.error).toMatch(/SHA-256 mismatch/);

    const junk = Buffer.concat([image, Buffer.from("extra")]);
    expect(validateFirmwareImage(junk).ok).toBe(false);
  });

  it("requires the appended SHA-256", () => {
    const result = validateFirmwareImage(buildImage({ hashAppended: false }));
    expect(result.ok).toBe(false);
  });

  it("rejects other firmware and other boards", () => {
    const foreign = validateFirmwareImage(buildImage({ marker: "SOME-OTHER-PROJECT" }));
    expect(foreign.ok).toBe(false);
    if (!foreign.ok) expect(foreign.error).toMatch(/build marker/);

    const otherBoard = validateFirmwareImage(buildImage({ marker: "USAGE-MONITOR-FW|esp32-s3-box|1.0|x" }));
    expect(otherBoard.ok).toBe(false);
    if (!otherBoard.ok) expect(otherBoard.error).toMatch(/esp32-s3-box/);
  });

  it("rejects files larger than the update slot", () => {
    const result = validateFirmwareImage(Buffer.alloc(APP_SLOT_BYTES + 1, 0xe9));
    expect(result.ok).toBe(false);
  });

  const realImage = path.join(process.cwd(), "public", "firmware", "usage-monitor-app.bin");
  it.skipIf(!existsSync(realImage))("accepts the real app image from npm run firmware:bundle", () => {
    const result = validateFirmwareImage(readFileSync(realImage));
    expect(result.checks.filter((check) => !check.ok)).toEqual([]);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.info.board).toBe(FIRMWARE_BOARD);
  });
});

describe("firmwareTag / firmwareOffer", () => {
  it("is HMAC-SHA256 over the documented message, lowercase hex", () => {
    const sha = "ab".repeat(32);
    const expected = createHmac("sha256", "hunter22").update(`usage-monitor-fw|${sha}|1234`).digest("hex");
    expect(firmwareTag("hunter22", sha, 1234)).toBe(expected);
    expect(firmwareTag("hunter23", sha, 1234)).not.toBe(expected);
  });

  const staged: StagedFirmware = {
    info: {
      size: 10,
      sha256: "a".repeat(64),
      digest: "b".repeat(64),
      version: "1.0",
      built: "x",
      board: FIRMWARE_BOARD,
    },
    uploadedAt: 0,
  };

  it("offers nothing until armed", () => {
    expect(firmwareOffer(null, null)).toBeUndefined();
    expect(firmwareOffer(staged, null)).toBeUndefined();
  });

  it("offers an armed image except to a device already running it", () => {
    const armed = { ...staged, armed: { tag: "c".repeat(64), at: 1 } };
    expect(firmwareOffer(armed, null)).toEqual({ s: "a".repeat(64), d: "b".repeat(64), n: 10, t: "c".repeat(64), v: "1.0" });
    expect(firmwareOffer(armed, "d".repeat(64))).toBeDefined();
    expect(firmwareOffer(armed, "b".repeat(64))).toBeUndefined();
  });
});

// ---- routes -----------------------------------------------------------------

describe("firmware routes", () => {
  let storeDir: string;
  const original = { quota: process.env.QUOTA_TOKEN, device: process.env.DEVICE_TOKEN };
  const AUTH = { "x-quota-token": "test-admin" };
  const PASSWORD = "board-ota-pass";

  beforeEach(async () => {
    storeDir = await mkdtemp(path.join(os.tmpdir(), "firmware-test-"));
    process.env.STORE_DIR = storeDir;
    process.env.QUOTA_TOKEN = "test-admin";
    delete process.env.DEVICE_TOKEN;
    delete (globalThis as Record<symbol, unknown>)[Symbol.for("usage-monitor.fw-reports")];
    vi.resetModules();
  });

  afterEach(async () => {
    delete process.env.STORE_DIR;
    for (const [key, value] of [["QUOTA_TOKEN", original.quota], ["DEVICE_TOKEN", original.device]] as const) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await rm(storeDir, { recursive: true, force: true });
  });

  const routes = async () => ({
    main: await import("../src/app/api/firmware/route"),
    arm: await import("../src/app/api/firmware/arm/route"),
    image: await import("../src/app/api/firmware/image/route"),
    device: await import("../src/app/api/device/route"),
  });

  function upload(bytes: Buffer, headers: Record<string, string> = AUTH, type = "application/octet-stream") {
    return new Request("http://localhost/api/firmware", {
      method: "POST",
      headers: { ...headers, "content-type": type, "content-length": String(bytes.length) },
      body: new Uint8Array(bytes),
    });
  }

  function arm(otaPassword: string, headers: Record<string, string> = AUTH) {
    return new Request("http://localhost/api/firmware/arm", {
      method: "POST",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify({ otaPassword, sha256: createHash("sha256").update(buildImage()).digest("hex") }),
    });
  }

  const devicePoll = (headers: Record<string, string> = {}) =>
    new Request("http://localhost/api/device", { headers });

  it("requires admin auth for upload, arm, status and cancel", async () => {
    const { main, arm: armRoute } = await routes();
    expect((await main.POST(upload(buildImage(), {}))).status).toBeGreaterThanOrEqual(401);
    expect((await armRoute.POST(arm(PASSWORD, {}))).status).toBeGreaterThanOrEqual(401);
    expect((await main.GET(new Request("http://localhost/api/firmware"))).status).toBeGreaterThanOrEqual(401);
    expect((await main.DELETE(new Request("http://localhost/api/firmware", { method: "DELETE" }))).status).toBeGreaterThanOrEqual(401);
  });

  it("wants a raw octet-stream body and refuses invalid images with the checks", async () => {
    const { main } = await routes();
    expect((await main.POST(upload(buildImage(), AUTH, "application/json"))).status).toBe(415);
    const bad = await main.POST(upload(buildImage({ marker: "NOPE" })));
    expect(bad.status).toBe(400);
    const body = (await bad.json()) as { error: string; checks: { ok: boolean }[] };
    expect(body.checks.some((check) => !check.ok)).toBe(true);
    expect(await readdir(storeDir)).toEqual([]);
  });

  it("upload → arm → device offer → download, never storing the OTA password", async () => {
    const { main, arm: armRoute, image, device } = await routes();
    const bytes = buildImage();
    const sha = createHash("sha256").update(bytes).digest("hex");
    const digest = bytes.subarray(bytes.length - 32).toString("hex");

    const staged = await main.POST(upload(bytes));
    expect(staged.status).toBe(200);
    expect(((await staged.json()) as { staged: { armed: boolean } }).staged.armed).toBe(false);

    // Staged but not armed: no offer, no download.
    expect(((await (await device.GET(devicePoll())).json()) as { fw?: unknown }).fw).toBeUndefined();
    expect((await image.GET(new Request("http://localhost/api/firmware/image"))).status).toBe(404);

    expect((await armRoute.POST(arm("short"))).status).toBe(400);
    expect((await armRoute.POST(arm(PASSWORD))).status).toBe(200);
    const meta = await readFile(path.join(storeDir, "firmware", "staged.json"), "utf8");
    expect(meta).not.toContain(PASSWORD);

    const payload = (await (await device.GET(devicePoll({ "x-fw-id": "usage-monitor-ab12", "x-fw-version": "0.1.0", "x-fw-digest": "0".repeat(64) }))).json()) as {
      fw?: { s: string; d: string; n: number; t: string; v: string };
    };
    expect(payload.fw).toEqual({ s: sha, d: digest, n: bytes.length, t: firmwareTag(PASSWORD, sha, bytes.length), v: "1.2.3" });

    // A board already running the build is not offered it again.
    const current = (await (await device.GET(devicePoll({ "x-fw-digest": digest }))).json()) as { fw?: unknown };
    expect(current.fw).toBeUndefined();

    const download = await image.GET(new Request("http://localhost/api/firmware/image"));
    expect(download.status).toBe(200);
    expect(download.headers.get("content-type")).toBe("application/octet-stream");
    expect(Buffer.from(await download.arrayBuffer()).equals(bytes)).toBe(true);

    // The board shows up in the status panel with what it reported.
    const status = (await (await main.GET(new Request("http://localhost/api/firmware", { headers: AUTH }))).json()) as {
      devices: { id: string; version: string }[];
    };
    expect(status.devices.map((d) => [d.id, d.version])).toContainEqual(["usage-monitor-ab12", "0.1.0"]);

    // Cancel: the offer is gone on the next poll.
    expect((await main.DELETE(new Request("http://localhost/api/firmware", { method: "DELETE", headers: AUTH }))).status).toBe(200);
    expect(((await (await device.GET(devicePoll())).json()) as { fw?: unknown }).fw).toBeUndefined();
  });

  it("serializes replacement uploads and refuses stale approval", async () => {
    const { main, arm: armRoute } = await routes();
    const other = buildImage({ marker: `USAGE-MONITOR-FW|${FIRMWARE_BOARD}|2.0|today|portal-v1` });
    await main.POST(upload(buildImage()));
    await main.POST(upload(other));
    expect((await armRoute.POST(arm(PASSWORD))).status).toBe(409);
    const { stageFirmware, clearFirmware, readStaged } = await import("@/lib/firmware");
    const checked = validateFirmwareImage(other);
    if (!checked.ok) throw Error(checked.error);
    await Promise.all([stageFirmware(other, checked.info), clearFirmware()]);
    expect(await readStaged()).toBeNull();
  });

  it("never serves or arms a staged file that changed on disk", async () => {
    const { main, arm: armRoute, image } = await routes();
    expect((await main.POST(upload(buildImage()))).status).toBe(200);
    expect((await armRoute.POST(arm(PASSWORD))).status).toBe(200);
    await writeFile(path.join(storeDir, "firmware", "staged.bin"), Buffer.from("tampered"));
    expect((await image.GET(new Request("http://localhost/api/firmware/image"))).status).toBe(410);
    expect((await armRoute.POST(arm(PASSWORD))).status).toBe(409);
  });

  it("the download follows DEVICE_TOKEN like /api/device", async () => {
    process.env.DEVICE_TOKEN = "dev-token";
    const { image } = await routes();
    expect((await image.GET(new Request("http://localhost/api/firmware/image"))).status).toBe(401);
  });
});

describe("proxy rules for the firmware upload", () => {
  const request = (url: string, type: string, length: number) =>
    new Request(url, { method: "POST", headers: { "content-type": type, "content-length": String(length) } });

  it("allows octet-stream only on POST /api/firmware", () => {
    expect(contentTypeOk(request("http://localhost/api/firmware", "application/octet-stream", 10))).toBe(true);
    expect(contentTypeOk(request("http://localhost/api/firmware", "application/json", 10))).toBe(false);
    expect(contentTypeOk(request("http://localhost/api/config", "application/octet-stream", 10))).toBe(false);
    expect(contentTypeOk(request("http://localhost/api/firmware/arm", "application/octet-stream", 10))).toBe(false);
    expect(contentTypeOk(request("http://localhost/api/firmware", "text/plain", 10))).toBe(false);
  });

  it("raises the body cap to the update slot for that route only", () => {
    expect(bodySizeCheck(request("http://localhost/api/firmware", "application/octet-stream", APP_SLOT_BYTES))).toBeNull();
    expect(bodySizeCheck(request("http://localhost/api/firmware", "application/octet-stream", APP_SLOT_BYTES + 1))?.status).toBe(413);
    expect(bodySizeCheck(request("http://localhost/api/config", "application/json", 300 * 1024))?.status).toBe(413);
  });
});
