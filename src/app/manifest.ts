import type { MetadataRoute } from "next";

/**
 * "Add to Home screen" on the phone opens straight into the full-screen
 * display, either way up, with no browser bars. `id` equals the start URL the
 * first version had, so phones that already installed it keep the same app.
 */
export default function manifest(): MetadataRoute.Manifest {
  const icon = { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" };
  return {
    id: "/display",
    name: "Usage Monitor Display",
    short_name: "Usage",
    description: "Live AI usage meters on an old phone. Same feed as the CYD.",
    lang: "en",
    categories: ["utilities", "productivity"],
    start_url: "/display",
    scope: "/",
    display: "fullscreen",
    display_override: ["fullscreen", "standalone"],
    orientation: "any",
    background_color: "#040a12",
    theme_color: "#040a12",
    icons: [
      icon,
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    shortcuts: [
      { name: "Display", description: "The full-screen meters", url: "/display", icons: [icon] },
      { name: "Insights", description: "How usage has moved over time", url: "/insights", icons: [icon] },
    ],
    screenshots: [
      { src: "/icons/screen-wide.png", sizes: "1280x720", type: "image/png", form_factor: "wide", label: "Every plan on one screen" },
      { src: "/icons/screen-narrow.png", sizes: "720x1280", type: "image/png", form_factor: "narrow", label: "The same meters, upright" },
    ],
  };
}
