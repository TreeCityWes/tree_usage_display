import { NextResponse } from "next/server";
import { adminGuard } from "@/lib/admin-auth";
import { armFirmware, firmwareStatus, readStaged, readStagedImage } from "@/lib/firmware";
import { OTA_PASSWORD_MAX, OTA_PASSWORD_MIN } from "@/lib/firmware-limits";

export const dynamic = "force-dynamic";

/**
 * Release the staged image to devices. The body carries the board's OTA
 * password; the server derives the HMAC tag the device will check and then
 * forgets the password (it is never stored or logged). A board whose OTA
 * password differs refuses the image and reports "err:auth".
 */
export async function POST(request: Request) {
  const denied = await adminGuard(request);
  if (denied) return denied;

  const body = (await request.json().catch(() => null)) as { otaPassword?: unknown } | null;
  const otaPassword = typeof body?.otaPassword === "string" ? body.otaPassword : "";
  if (otaPassword.length < OTA_PASSWORD_MIN || otaPassword.length > OTA_PASSWORD_MAX) {
    return NextResponse.json(
      {
        error: `Enter the board's OTA password (${OTA_PASSWORD_MIN}-${OTA_PASSWORD_MAX} characters, set in its setup portal).`,
      },
      { status: 400 },
    );
  }

  const staged = await readStaged();
  if (!staged) {
    return NextResponse.json({ error: "Upload a firmware file first." }, { status: 409 });
  }
  // Re-check the bytes on disk so a damaged file is never offered.
  if (!(await readStagedImage(staged))) {
    return NextResponse.json(
      { error: "The stored firmware file is missing or damaged. Upload it again." },
      { status: 409 },
    );
  }
  await armFirmware(staged, otaPassword);
  return NextResponse.json(await firmwareStatus());
}
