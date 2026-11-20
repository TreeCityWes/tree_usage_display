import type { Metadata, Viewport } from "next";
import { PhoneDisplay } from "@/components/phone-display";

// Full-screen display for an old phone on a stand. No login gate: it reads the
// same /api/device payload the CYD reads, which is already open on the LAN
// unless DEVICE_TOKEN is set (then the page falls back to the admin session).
export const metadata: Metadata = {
  title: "Usage Monitor Display",
  description: "Full-screen usage display for a phone. Same feed as the CYD.",
  appleWebApp: { capable: true, title: "Usage", statusBarStyle: "black-translucent" },
  icons: { apple: "/icons/apple-touch-icon.png" },
};

export const viewport: Viewport = {
  themeColor: "#040a12",
  viewportFit: "cover",
};

export default function DisplayPage() {
  return <PhoneDisplay />;
}
