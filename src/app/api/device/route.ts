import { NextResponse } from "next/server";
import { maybeCollect } from "@/lib/collectors/run";
import { toDevicePayload } from "@/lib/quotas";
import { readStore, writeStore } from "@/lib/store";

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
  void maybeCollect({ wait: false });
  const url = new URL(request.url);
  const focus = url.searchParams.get("focus");

  const current = await readStore();
  const needsWrite =
    !!focus && (current.autoFocus !== false || current.focusedFeedId !== focus);
  const store = needsWrite
    ? await writeStore((prev) => ({
        ...prev,
        autoFocus: false,
        focusedFeedId: focus as string,
      }))
    : current;

  return cors(NextResponse.json(toDevicePayload(store, Date.now())));
}
