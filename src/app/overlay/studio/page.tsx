import type { Metadata } from "next";
import { OverlayStudio } from "@/components/overlay/studio";

export const metadata: Metadata = { title: "Stream overlay" };

export default function OverlayStudioPage() {
  return <OverlayStudio />;
}
