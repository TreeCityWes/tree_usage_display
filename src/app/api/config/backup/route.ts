import { NextResponse } from "next/server";
import { adminGuard } from "@/lib/admin-auth";
import { createBackup, restoreBackup, type BackupChange } from "@/lib/backup";
import { SettingError } from "@/lib/setting-error";
import { readStore, writeStore } from "@/lib/store";

export const dynamic = "force-dynamic";

/** Downloads the display settings and feed configuration. Never credentials, tokens or usage. */
export async function GET(request: Request) {
  const denied = await adminGuard(request);
  if (denied) return denied;
  const now = new Date();
  const backup = createBackup(await readStore(), now.getTime());
  // The server's own date (sv-SE prints YYYY-MM-DD), not UTC's.
  const day = now.toLocaleDateString("sv-SE");
  return new NextResponse(`${JSON.stringify(backup, null, 2)}\n`, {
    headers: {
      "Content-Type": "application/json",
      "Content-Disposition": `attachment; filename="usage-monitor-settings-${day}.json"`,
      "Cache-Control": "no-store",
    },
  });
}

/**
 * Restores a file from GET: all of it, or nothing and a 400 that says what is
 * wrong. Answers `{ dryRun, changes }`; `?dryRun=1` only lists the changes.
 */
export async function POST(request: Request) {
  const denied = await adminGuard(request);
  if (denied) return denied;
  const file = (await request.json().catch(() => undefined)) as unknown;
  if (file === undefined) return NextResponse.json({ error: "The file is not valid JSON." }, { status: 400 });

  const dryRun = new URL(request.url).searchParams.get("dryRun") === "1";
  try {
    let changes: BackupChange[] = [];
    if (dryRun) {
      ({ changes } = restoreBackup(await readStore(), file, Date.now()));
    } else {
      // Validated against the store it replaces, inside the write lock; a throw writes nothing.
      await writeStore((current) => {
        const restored = restoreBackup(current, file, Date.now());
        changes = restored.changes;
        return restored.store;
      });
    }
    return NextResponse.json({ dryRun, changes });
  } catch (error) {
    if (error instanceof SettingError) return NextResponse.json({ error: error.message }, { status: 400 });
    throw error;
  }
}
