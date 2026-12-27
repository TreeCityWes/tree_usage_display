import { NextResponse } from "next/server";
import { adminGuard } from "@/lib/admin-auth";
import { configuredSources } from "@/lib/collectors/configured";
import { readHistory, HISTORY_RETENTION_DAYS } from "@/lib/history";
import { buildSnapshots } from "@/lib/quota-core";
import { readStore } from "@/lib/store";
import { subscriptionReport } from "@/lib/subscriptions";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const denied = await adminGuard(request);
  if (denied) return denied;
  const [store, configured] = await Promise.all([readStore(), configuredSources()]);
  const now = Date.now();
  const { feeds } = buildSnapshots(store, now, configured);
  const history = await readHistory(store, now, HISTORY_RETENTION_DAYS, undefined, Infinity);
  return NextResponse.json(subscriptionReport(store, feeds, history), { headers: { "Cache-Control": "no-store" } });
}
