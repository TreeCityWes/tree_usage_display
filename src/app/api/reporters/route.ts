import { NextResponse } from "next/server";
import { adminGuard } from "@/lib/admin-auth";
import { agyLocalStatus, type AgyLocalStatus } from "@/lib/collectors/antigravity";
import { forgetReporter } from "@/lib/collectors/run";
import { addReporter, listReporters, ReportersFileError, revokeReporter, type ReporterView } from "@/lib/reporters";
import { SettingError } from "@/lib/setting-error";

export const dynamic = "force-dynamic";

export type ReportersPayload = {
  /** This server's clock, to count "2 minutes ago" from. */
  now: number;
  reporters: ReporterView[];
  /** agy on this server itself. */
  local: AgyLocalStatus;
};

const NO_STORE = { "Cache-Control": "no-store" };

async function respond(work: () => Promise<Response>): Promise<Response> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof SettingError) return NextResponse.json({ error: error.message }, { status: 400, headers: NO_STORE });
    if (error instanceof ReportersFileError) return NextResponse.json({ error: error.message }, { status: 500, headers: NO_STORE });
    throw error;
  }
}

export async function GET(request: Request) {
  const denied = await adminGuard(request);
  if (denied) return denied;
  return respond(async () => {
    const now = Date.now();
    const payload: ReportersPayload = { now, reporters: await listReporters(now), local: await agyLocalStatus() };
    return NextResponse.json(payload, { headers: NO_STORE });
  });
}

/** { name, sources? } adds a reporter. The answer holds its token, this once. */
export async function POST(request: Request) {
  const denied = await adminGuard(request);
  if (denied) return denied;
  return respond(async () => {
    const body: unknown = await request.json().catch(() => null);
    return NextResponse.json(await addReporter(body), { status: 201, headers: NO_STORE });
  });
}

/** ?id=... revokes a reporter; its next report is refused. */
export async function DELETE(request: Request) {
  const denied = await adminGuard(request);
  if (denied) return denied;
  return respond(async () => {
    const id = new URL(request.url).searchParams.get("id") ?? "";
    if (!(await revokeReporter(id))) return NextResponse.json({ error: "There is no such reporter." }, { status: 404, headers: NO_STORE });
    await forgetReporter(id);
    return NextResponse.json({ ok: true }, { headers: NO_STORE });
  });
}
