import { NextResponse } from "next/server";
import { getCollectorStatus, maybeCollect } from "@/lib/collectors/run";
import { toSnapshot } from "@/lib/quotas";
import { readStore } from "@/lib/store";

export const dynamic = "force-dynamic";

export async function GET() {
  const first = getCollectorStatus().lastAt === null;
  if (first) await maybeCollect({ wait: true });
  else void maybeCollect({ wait: false });
  const store = await readStore();
  return NextResponse.json(
    { ...toSnapshot(store, Date.now()), collectors: getCollectorStatus() },
    { headers: { "Cache-Control": "no-store" } },
  );
}
