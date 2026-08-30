import { NextResponse } from "next/server";
import { readGuard } from "@/lib/auth";
import { configuredSources } from "@/lib/collectors/configured";
import { maybeCollect } from "@/lib/collectors/run";
import { toDevicePayload } from "@/lib/quotas";
import { readStore } from "@/lib/store";

export const dynamic = "force-dynamic";

function cors(res: NextResponse) {
  res.headers.set("Access-Control-Allow-Origin", "*");
  res.headers.set("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.headers.set("Cache-Control", "no-store");
  return res;
}

export async function OPTIONS() {
  return cors(new NextResponse(null, { status: 204 }));
}

export async function GET(request: Request) {
  const unauthorized = readGuard(request);
  if (unauthorized) return unauthorized;
  void maybeCollect({ wait: false });
  const [store, configured] = await Promise.all([readStore(), configuredSources()]);
  return cors(NextResponse.json(toDevicePayload(store, Date.now(), configured)));
}
