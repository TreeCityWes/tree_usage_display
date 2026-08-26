import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono, Oxanium, Share_Tech_Mono } from "next/font/google";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

const display = Oxanium({
  variable: "--font-chakra",
  subsets: ["latin"],
  weight: ["500", "600", "700"],
});

const lcd = Share_Tech_Mono({
  variable: "--font-share",
  subsets: ["latin"],
  weight: "400",
});

export const metadata: Metadata = {
  title: "LimitRig — amber CRT quota monitor",
  description:
    "P3 amber skin of the 320×240 ESP32 quota bezel. Hourly, daily, and weekly subscription caps, live every few seconds.",
};

export const viewport: Viewport = {
  themeColor: "#120c08",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`dark ${geistSans.variable} ${geistMono.variable} ${display.variable} ${lcd.variable} h-full antialiased`}
    >
      <body className="flex min-h-full flex-col bg-[#120c08] text-foreground">{children}</body>
    </html>
  );
}
