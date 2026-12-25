import { headers } from "next/headers";
import type { Metadata, Viewport } from "next";
import { Archivo, Atkinson_Hyperlegible_Next, Old_Standard_TT, Oxanium, Share_Tech_Mono } from "next/font/google";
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

/*
 * Fonts of single display faces. Not preloaded: a browser fetches the file only
 * when that face is on screen, so the others pay nothing. The files sit in
 * .next/static with the rest, which the phone bundle copies whole.
 */
const almanac = Old_Standard_TT({
  variable: "--font-almanac",
  subsets: ["latin"],
  weight: "400",
  style: ["normal", "italic"],
  preload: false,
});
const numerals = Archivo({
  variable: "--font-numerals",
  subsets: ["latin"],
  axes: ["wdth"],
  preload: false,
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

export default async function RootLayout({ children }: LayoutProps<"/">) {
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  return (
    // The boot script sets the remembered palette on <html> before React hydrates.
    <html
      lang="en"
      suppressHydrationWarning
      className={`${display.variable} ${lcd.variable} ${body.variable} ${almanac.variable} ${numerals.variable} h-full antialiased`}
    >
      <head>
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: UI_THEME_BOOT }} />
      </head>
      <body className="flex min-h-full flex-col">
        <ToastProvider>{children}</ToastProvider>
      </body>
    </html>
  );
}
