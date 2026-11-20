import { NextResponse } from "next/server";
import { adminGuard } from "@/lib/admin-auth";
import {
  clearFirmware,
  firmwareStatus,
  stageFirmware,
  validateFirmwareImage,
} from "@/lib/firmware";
import { APP_SLOT_BYTES } from "@/lib/firmware-limits";

export const dynamic = "force-dynamic";

/** Updater status for /config: the staged image (if any) and what each board reports. */
export async function GET(request: Request) {
  const denied = await adminGuard(request);
  if (denied) return denied;
  return NextResponse.json(await firmwareStatus(), { headers: { "Cache-Control": "no-store" } });
}

/**
 * Upload the app image as a raw application/octet-stream body. It is fully
 * validated before it is stored; a new upload replaces (and disarms) any
 * earlier one, so a device is never offered an image nobody re-confirmed.
 */
export async function POST(request: Request) {
  const denied = await adminGuard(request);
  if (denied) return denied;

  const type = (request.headers.get("content-type") ?? "").toLowerCase();
  if (!type.startsWith("application/octet-stream")) {
    return NextResponse.json(
      { error: "Send the .bin file as application/octet-stream." },
      { status: 415 },
    );
  }
  const length = Number(request.headers.get("content-length"));
  if (!Number.isFinite(length) || length <= 0 || length > APP_SLOT_BYTES) {
    return NextResponse.json(
      { error: `Firmware must be 1 to ${APP_SLOT_BYTES} bytes.` },
      { status: 413 },
    );
  }

  const bytes = Buffer.from(await request.arrayBuffer());
  if (bytes.length !== length) {
    return NextResponse.json({ error: "Upload was cut short; try again." }, { status: 400 });
  }
  const result = validateFirmwareImage(bytes);
  if (!result.ok) {
    return NextResponse.json({ error: result.error, checks: result.checks }, { status: 400 });
  }
  await stageFirmware(bytes, result.info);
  return NextResponse.json({ ...(await firmwareStatus()), checks: result.checks });
}

/** Cancel: devices stop being offered the image on their next poll. */
export async function DELETE(request: Request) {
  const denied = await adminGuard(request);
  if (denied) return denied;
  await clearFirmware();
  return NextResponse.json(await firmwareStatus());
}
