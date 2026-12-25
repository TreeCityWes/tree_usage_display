import type { DeviceFirmwareReport } from "@/lib/firmware";
import { lasted } from "@/lib/collectors/health";

/** What a small display's own reports mean, in words, for the Device settings. */

/** GET /api/firmware. */
export type FirmwareStatus = {
  slotBytes: number;
  staged: {
    size: number;
    sha256: string;
    digest: string;
    version: string;
    built: string;
    board: string;
    uploadedAt: number;
    armed: boolean;
    armedAt: number | null;
  } | null;
  devices: DeviceFirmwareReport[];
};

/** Displays ask every 5 to 10 seconds, so after this long one is switched off or out of reach. */
export const BOARD_GONE_MS = 2 * 60_000;

const RESULT_TEXT: Record<string, string> = {
  ok: "Updated.",
  "err:auth": "It refused the update: the update password is not the one saved on this display.",
  "err:no-ota-password": "It refused the update: it has no update password. Set one on its setup page.",
  "err:sha": "The download was damaged. It tries again later.",
  "err:size": "The download had the wrong size. It tries again later.",
  "err:short": "The download stopped early. It tries again later.",
  "err:too-big": "The file does not fit this display.",
  "err:write": "It could not write the update to its memory.",
  "err:verify": "It rejected the file after downloading it.",
  "err:begin": "It could not start the update.",
  "rolled-back": "The new version could not confirm a working display and went back to the previous version.",
};

export function resultText(result: string | undefined): string {
  if (!result) return "";
  if (RESULT_TEXT[result]) return RESULT_TEXT[result];
  if (result.startsWith("err:http")) return `The download failed (${result.slice(4)}). It tries again later.`;
  return result;
}

export type BoardView = {
  state: "ok" | "warn" | "crit" | "stale";
  /** One or two words for the pill. */
  word: string;
  detail: string;
};

export function boardView(device: DeviceFirmwareReport, staged: FirmwareStatus["staged"], now: number): BoardView {
  const quiet = now - device.seenAt;
  const failed = device.result?.startsWith("err") || device.result === "rolled-back";
  const current = Boolean(staged && device.digest === staged.digest);
  if (quiet > BOARD_GONE_MS) {
    return { state: "stale", word: "Not answering", detail: `Last seen ${lasted(quiet)} ago. Check its power and the Wi-Fi.` };
  }
  if (failed && !current) {
    return { state: device.result === "rolled-back" ? "warn" : "crit", word: device.result === "rolled-back" ? "Went back" : "Update failed", detail: resultText(device.result) };
  }
  if (staged?.armed && !current) return { state: "warn", word: "Updating", detail: `It fetches version ${staged.version} the next time it asks, then restarts.` };
  if (staged?.armed && current) return { state: "ok", word: "Up to date", detail: "Running the version you sent." };
  return { state: "ok", word: "Connected", detail: "Getting readings from this server." };
}

export type UpdateStep = 1 | 2 | 3;
/** Where the update stands: 1 choose a file, 2 send it, 3 the displays install it. */
export const updateStep = (staged: FirmwareStatus["staged"]): UpdateStep => (!staged ? 1 : staged.armed ? 3 : 2);
