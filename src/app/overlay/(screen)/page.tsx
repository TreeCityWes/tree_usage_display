import type { Metadata } from "next";
import { OverlayScreen } from "@/components/overlay/overlay-screen";
import { parseOptions } from "@/components/overlay/options";

/**
 * A browser source for OBS: `/overlay?layout=bar&...` (see options.ts, or build
 * the address at /overlay/studio). No login gate: like /display it shows only
 * what /api/device already gives any device on the network.
 */
export const metadata: Metadata = {
  title: "Stream overlay",
  description: "AI plan usage as an OBS browser source.",
};

// The page itself must paint nothing: OBS lays it straight over the video.
const CLEAR = "html,body{background:transparent!important;color-scheme:normal!important;overflow:hidden!important}";

export default async function OverlayPage({ searchParams }: PageProps<"/overlay">) {
  return (
    <>
      <style>{CLEAR}</style>
      <OverlayScreen options={parseOptions(await searchParams)} />
    </>
  );
}
