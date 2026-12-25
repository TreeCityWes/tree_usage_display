import { NextResponse } from "next/server";
import { adminGuard } from "@/lib/admin-auth";
import { isSecretName, secretStatuses, writeSecrets } from "@/lib/secrets";
import { configuredSources } from "@/lib/collectors/configured";

export const dynamic = "force-dynamic";

/**
 * Accepts { NAME: "value" } pairs for allowlisted credential names only.
 * An empty string deletes the stored key. Values are never echoed back —
 * the response carries the same masked status shape as GET /api/config.
 */
export async function PUT(request: Request) {
  const denied = await adminGuard(request);
  if (denied) return denied;

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ error: "Invalid JSON." }, { status: 400 });
  }

  const patch: Record<string, string> = {};
  const rejected: string[] = [];
  for (const [name, value] of Object.entries(body)) {
    if (!isSecretName(name)) {
      rejected.push(name);
      continue;
    }
    if (typeof value !== "string") {
      return NextResponse.json({ error: `${name} must be a string.` }, { status: 400 });
    }
    patch[name] = value;
  }

  if (rejected.length > 0) {
    return NextResponse.json(
      { error: `Not a configurable credential: ${rejected.join(", ")}` },
      { status: 400 },
    );
  }
  if (Object.keys(patch).length === 0) {
    return NextResponse.json({ error: "No credentials in the request." }, { status: 400 });
  }

  try {
    await writeSecrets(patch);
  } catch (err) {
    console.error("secrets.json could not be updated:", (err as NodeJS.ErrnoException)?.code ?? "unknown error");
    return NextResponse.json(
      { error: "The credentials file could not be read or written. Nothing was changed; try again." },
      { status: 500 },
    );
  }
  return NextResponse.json({
    ok: true,
    secrets: await secretStatuses(),
    configuredSources: [...(await configuredSources())],
  });
}
