import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // `npm run dev` binds 0.0.0.0, so the dev server is reachable from the LAN —
  // but Next only trusts dev-asset requests from origins listed here. Browsing
  // the dev server from another machine? Add your LAN host, e.g.
  //   ALLOWED_DEV_ORIGINS=192.168.1.90 npm run dev
  // (Production builds don't use this.)
  allowedDevOrigins: [
    "127.0.0.1",
    ...(process.env.ALLOWED_DEV_ORIGINS?.split(",").map((origin) => origin.trim()) ?? []),
  ],
  // The Docker image builds with NEXT_OUTPUT=standalone so `node server.js`
  // can run without node_modules. Left off otherwise: `npm run start` and the
  // standalone output tracer disagree about how to serve the app.
  ...(process.env.NEXT_OUTPUT === "standalone" ? { output: "standalone" as const } : {}),
  // The tracer sees `path.join(cwd, "data", "firmware")` in the updater and
  // copies the firmware sources and route files into the standalone output.
  // The server never reads them.
  // Next 16.4 loads this runtime by name, which the tracer misses: without it every API route in the
  // Docker image answers 500 ("Cannot find module …/app-route-turbo.runtime.prod.js").
  outputFileTracingIncludes: {
    "/**": ["node_modules/next/dist/compiled/next-server/app-{page,route}-turbo.runtime.prod.js"],
  },
  outputFileTracingExcludes: {
    // backups/ and dist/ hold flash dumps and old bundles (a CYD dump carries Wi-Fi credentials).
    // Best effort only: on Windows the tracer joins these into backslash globs that may match nothing.
    // The real gates are the allowlists in scripts/phone-bundle.mjs and the Dockerfile.
    "/**": [
      "firmware/**/*",
      "src/**/*",
      "backups/**/*",
      "dist/**/*",
      "data/**/*",
      "flasher/**/*",
      "coverage/**/*",
      "agent-tools/**/*",
      ".work/**/*",
      ".venv/**/*",
      "artifacts/**/*",
      ".env*",
      "tests/**/*",
      "scripts/**/*",
      "docs/**/*",
      "*.md",
    ],
  },
};

export default nextConfig;
