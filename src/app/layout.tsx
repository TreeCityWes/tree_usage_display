import type { Metadata, Viewport } from "next";
import { Oxanium, Share_Tech_Mono } from "next/font/google";
import "./globals.css";

const display = Oxanium({
  variable: "--font-display",
  subsets: ["latin"],
  weight: ["500", "600", "700"],
});

const lcd = Share_Tech_Mono({
  variable: "--font-lcd",
  subsets: ["latin"],
  weight: "400",
});

export const metadata: Metadata = {
  title: "TreeCity.Dev Usage Monitor",
  description:
    "Companion server for the ESP32 CYD usage display: live AI plan and API meters on a 240×320 TFT, mirrored here.",
};

export const viewport: Viewport = {
  themeColor: "#040a12",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${display.variable} ${lcd.variable} h-full antialiased`}>
      <body className="flex min-h-full flex-col bg-[#040a12] text-foreground">{children}</body>
    </html>
  );
}
