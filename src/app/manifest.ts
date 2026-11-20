import type { MetadataRoute } from "next";

/**
 * "Add to Home screen" on the phone opens straight into the full-screen
 * display, landscape, with no browser bars.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Usage Monitor Display",
    short_name: "Usage",
    description: "Live AI usage meters on an old phone. Same feed as the CYD.",
    start_url: "/display",
    scope: "/",
    display: "fullscreen",
    orientation: "landscape",
    background_color: "#040a12",
    theme_color: "#040a12",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
