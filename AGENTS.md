<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Project commands & conventions

- Dev server: `npm run dev` binds `0.0.0.0:43127`.
- Checks: `npm run lint`, `npm run typecheck`, `npm test` (vitest).
- Palette/`COL_*` stay in lockstep between `src/lib/theme.ts` + `src/components/lcd-screen.tsx` and the `COL_*` macros in `firmware/src/main.cpp` — don't drift them. Default layout is portrait 240×320.
- Mutating API routes accept an admin session cookie or `X-Quota-Token` (`QUOTA_TOKEN`).
- Hardware is the USB-C **ESP32-2432S029** (inverted ILI9341). Flash: hold BOOT, tap RST, keep holding until Connected; never commit `firmware/include/secrets.h` or `.env`.
- Collectors are server-only. Unconfigured collectors are omitted from the device roster (no auto-ghost rows); users can optionally ghost a feed to render it dim at the bottom. OpenAI admin = API org $ (`OPENAI_ADMIN_KEY`; `OPENAI_ORG_ID` is env-only), Anthropic admin key (`ANTHROPIC_ADMIN_KEY`) = Claude API org $, Claude subscription is opt-in local OAuth (plan-wide 5H/weekly, plus the Fable model's scoped weekly limit as its own `claude-fable` feed — one shared payload fetch; other per-model and extra-usage windows are deliberately not shown), Codex is opt-in `CODEX_USAGE=1` reading `~/.codex/auth.json` and GET chatgpt.com/backend-api/wham/usage (windows keyed by `limit_window_seconds`; never refresh that token — OpenAI rotates refresh tokens and replay revokes the family), OpenCode Go is opt-in `OPENCODE_API_KEY` (`oc_sk_…`) → GET opencode.ai/zen/go/v1/usage, whose rolling/weekly/monthly percents ride the hour/day/week slots as 5H/W/M, Kimi Code uses Moonshot `sk-kimi-` / `MOONSHOT_API_KEY` for Code plan %, Kimi API uses `MOONSHOT_PLATFORM_KEY`, Z.ai is coding-plan % (`ZAI_API_KEY`; `GLM_API_KEY` is an alias), Grok needs `xai-token-` management key + team id (API prepaid $); SuperGrok/X Premium is a separate feed — opt-in `GROK_USAGE=1` reading the local `grok login` (`~/.grok/auth.json`, token nested under a `https://auth.x.ai::<id>` wrapper as `.key`), primary source the gRPC-web POST grok.com/grok_api_v2.GrokBuildBilling/GetGrokCreditsConfig (weekly `credit_usage_percent` float at proto path [1,1], reset at [1,5,1]; proto3 omits 0%), with cli-chat-proxy.grok.com/v1/billing dollars as the metered fallback; never refresh the token, Cursor is opt-in `CURSOR_COOKIE` (WorkosCursorSessionToken) — the plan meter is GET /api/usage-summary `totalPercentUsed` (legacy fast-request caps are the fallback), carried in the week slot with code "M" and resetAt at the billing-cycle end. Collectors label their real windows via window `code` ("5H", "M", "BAL"); unmetered windows are omitted from the device roster. `DEVICE_TOKEN` (env-only) gates read GETs when set; mutations need an admin session or `QUOTA_TOKEN`. Do not scrape the ChatGPT web app or Gemini Workspace.
- Firmware renders portrait 240×320 (`SCREEN_ROT 0`; use 2 if the case flips the panel).
