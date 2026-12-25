import { NextResponse } from "next/server";
import { storeReported } from "@/lib/collectors/run";
import { acceptReport, authenticateReporter, REPORT_MAX_BYTES, reportAllowed, ReportError, ReportersFileError } from "@/lib/reporters";
import { SettingError } from "@/lib/setting-error";
import { TOKEN_HEADER } from "../../../../scripts/reporter.mjs";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

/** The body as text, or null once it passes `max` bytes, whatever its Content-Length said. */
async function readBody(request: Request, max: number): Promise<string | null> {
  const reader = request.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return Buffer.concat(chunks).toString("utf8");
    size += value.length;
    if (size > max) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
}

/**
 * Readings from another computer (scripts/reporter.mjs). The only route that
 * takes a reporter token, and it takes nothing else: an admin session or
 * QUOTA_TOKEN does not work here, and a reporter token works nowhere else.
 */
export async function POST(request: Request) {
  try {
    // Before the body is read, so a stranger costs one hash at most.
    const reporter = await authenticateReporter(request.headers.get(TOKEN_HEADER));
    if (!reporter) return NextResponse.json({ error: "Unknown or revoked reporter token." }, { status: 401, headers: NO_STORE });
    if (!reportAllowed(reporter.id)) {
      return NextResponse.json({ error: "Too many reports. Send one every few minutes." }, { status: 429, headers: { ...NO_STORE, "Retry-After": "60" } });
    }
    const text = await readBody(request, REPORT_MAX_BYTES);
    if (text === null) return NextResponse.json({ error: "The report is too large." }, { status: 413, headers: NO_STORE });
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      return NextResponse.json({ error: "Invalid JSON." }, { status: 400, headers: NO_STORE });
    }
    const readings = await acceptReport(reporter.id, body);
    const ignored = await storeReported(reporter, readings);
    return NextResponse.json({ ok: true, serverTime: Date.now(), ignored }, { headers: NO_STORE });
  } catch (error) {
    if (error instanceof ReportError) {
      return NextResponse.json(
        { error: error.message, ...(error.code ? { code: error.code, serverTime: Date.now() } : {}) },
        { status: error.status, headers: NO_STORE },
      );
    }
    if (error instanceof SettingError) return NextResponse.json({ error: error.message }, { status: 400, headers: NO_STORE });
    if (error instanceof ReportersFileError) return NextResponse.json({ error: error.message }, { status: 500, headers: NO_STORE });
    throw error;
  }
}
