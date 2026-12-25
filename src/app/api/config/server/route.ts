import os from "node:os";
import { NextResponse } from "next/server";
import { adminGuard } from "@/lib/admin-auth";
import type { ServerInfo } from "@/lib/day-clock";
import { activeLook } from "@/lib/programme";
import { reachableAddresses } from "@/lib/reach";
import { readBook } from "@/lib/alert-book";
import { getCollectorStatus } from "@/lib/collectors/run";
import { historyHealth } from "@/lib/history";
import { readStore, storageHealth } from "@/lib/store";

export const dynamic = "force-dynamic";

function addresses(): ServerInfo["addresses"] {
  try {
    return reachableAddresses(os.networkInterfaces());
  } catch {
    // Android refuses the question to Termux; the page then asks the user instead.
    return [];
  }
}

/** The server's clock, the look showing now, and how other devices reach it. For the settings page only. */
export async function GET(request: Request) {
  const denied = await adminGuard(request);
  if (denied) return denied;
  const now = Date.now();
  const info: ServerInfo = {
    now,
    offsetMin: -new Date(now).getTimezoneOffset(),
    zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    look: activeLook(await readStore(), now),
    addresses: addresses(),
    port: Number(process.env.PORT) || null,
    needsToken: Boolean(process.env.DEVICE_TOKEN?.trim()),
    diagnostics: {
      build: process.env.MONITOR_BUILD ?? "development",
      uptime: Math.floor(process.uptime()),
      background: Boolean(process.env.MONITOR_ORIGIN),
      collectedAt: getCollectorStatus().lastAt,
      retries: (await readBook()).retries.length,
      ...storageHealth(),
      ...historyHealth(),
    },
  };
  return NextResponse.json(info, { headers: { "Cache-Control": "no-store" } });
}
