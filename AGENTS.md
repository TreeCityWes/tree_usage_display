<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Project commands & conventions

- Dev server: `npm run dev` binds `0.0.0.0:43127`.
- Checks: `npm run lint`, `npm run typecheck`, `npm test` (vitest).
- The 320×240 LCD layout is locked in lockstep between `src/lib/theme.ts` + `src/components/lcd-screen.tsx` and the `COL_*` macros in `firmware/src/main.cpp` — don't drift them.
- Mutating API routes honor an optional `QUOTA_TOKEN`, sent as the `X-Quota-Token` header.
- Hardware is the USB-C **ESP32-2432S029** (inverted ILI9341). Flash needs BOOT held; never commit `firmware/include/secrets.h` or `.env`.
- Collectors are server-only. OpenAI admin = API org $, Claude is opt-in local OAuth, Kimi `sk-kimi-` is Code plan %, Z.ai is coding-plan %, Grok needs `xai-token-` management key + team id. Do not scrape ChatGPT or Gemini Workspace.
