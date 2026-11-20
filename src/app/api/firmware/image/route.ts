import { readGuard } from "@/lib/auth";
import { readStaged, readStagedImage } from "@/lib/firmware";

export const dynamic = "force-dynamic";

/**
 * The device's download. Same guard as /api/device (open unless DEVICE_TOKEN
 * is set). The image is not secret; what protects the board is the HMAC tag
 * it checks with its OTA password plus the SHA-256 it checks after download.
 */
export async function GET(request: Request) {
  const unauthorized = readGuard(request);
  if (unauthorized) return unauthorized;
  const staged = await readStaged();
  if (!staged?.armed) {
    return Response.json({ error: "No firmware update is waiting." }, { status: 404 });
  }
  const bytes = await readStagedImage(staged);
  if (!bytes) {
    return Response.json({ error: "Stored firmware is missing or damaged." }, { status: 410 });
  }
  return new Response(new Uint8Array(bytes), {
    headers: {
      "Content-Type": "application/octet-stream",
      "Content-Length": String(bytes.length),
      "Cache-Control": "no-store",
    },
  });
}
