import type { Metadata, Viewport } from "next";
import { Atkinson_Hyperlegible_Next, Oxanium, Share_Tech_Mono } from "next/font/google";
import { ToastProvider } from "@/components/ui/toast";
import { UI_THEME_BOOT } from "@/lib/ui-theme";
import "./globals.css";

/** Headings and instrument labels. */
const display = Oxanium({
  variable: "--font-display",
  subsets: ["latin"],
  weight: ["500", "600", "700"],
});

/** Numerals and readouts. */
const lcd = Share_Tech_Mono({
  variable: "--font-lcd",
  subsets: ["latin"],
  weight: "400",
});

/** Body copy: drawn so that I/l/1 and O/0 cannot be confused, which suits keys and setup codes. */
const body = Atkinson_Hyperlegible_Next({
  variable: "--font-body",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "TreeCity.Dev Usage Monitor",
  description:
    "Companion server for the ESP32 CYD usage display: live AI plan and API meters on a 240×320 TFT, mirrored here.",
};

export const viewport: Viewport = {
  themeColor: "#040a12",
  viewportFit: "cover",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    // The boot script sets the remembered palette on <html> before React hydrates.
    <html
      lang="en"
      suppressHydrationWarning
      className={`${display.variable} ${lcd.variable} ${body.variable} h-full antialiased`}
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: UI_THEME_BOOT }} />
      </head>
      <body className="flex min-h-full flex-col">
        <ToastProvider>{children}</ToastProvider>
      </body>
    </html>
  );
}
