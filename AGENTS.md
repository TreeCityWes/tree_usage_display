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
- Web UI: build from `@/components/ui` (read `src/components/ui/README.md`; everything is on `/ui-kit` in development) inside `AppShell` (`src/components/site-nav.tsx`). Colours are the role tokens of `src/lib/ui-theme.ts` as Tailwind names (`bg-panel`, `text-dim`, ...), derived from the nine palette roles so light palettes work: no hex values, no level shown by colour alone.
- Faces: `src/lib/faces.ts` is the registry. A face needs an entry there, a phone component in `src/components/faces/index.ts`, and, only with `cyd: true`, firmware plus a preview in `src/components/cyd-faces/index.ts`. The CYD falls back to classic for the rest. Colorways live in `theme.ts`, saved palettes (`saved:<id>`) in `saved-themes.ts`, clock-driven looks in `programme.ts`; `activeLook` resolves what is on screen now.
- The device payload is a contract with shipped firmware: only add optional keys, and leave them out at their defaults.
- Data files in `STORE_DIR` (default `data/`): `store.json`, `secrets.json`, `auth.json`, `reporters.json`, `history.jsonl`, `alerts.json`, `firmware/`. Never commit, print or copy them.
- Reporters (`src/lib/reporters.ts`, `POST /api/readings`, `scripts/reporter.mjs`): another computer sends its Antigravity reading with its own hashed, revocable token, which must never open anything else.
- Words: `src/lib/insights.ts` turns readings into pace, forecasts and sentences, `src/lib/glossary.ts` holds the one definition of each term (for InfoTips and `/guide`), and `src/components/guide/providers.ts` says where each provider's numbers come from. When behaviour changes, update these and the matching page in `docs/`; `tests/guide.test.ts` and `tests/docs-links.test.ts` catch drift and dead links.
- Alerts: what happened is decided in `src/lib/alerts.ts`, worded and formatted per service in `alert-message.ts` (client-safe, also draws the settings preview), sent in `alert-delivery.ts` (the only place that may call a user-supplied address; its header records the SSRF policy), and remembered in `data/alerts.json` by `alert-book.ts`. Default `alertPrefs` must keep sending only critical and recovery. Clean provider text with `cleanText` before it enters an event.
- Collectors are server-only. Unconfigured collectors are omitted from the device roster (no auto-ghost rows); users can optionally ghost a feed to render it dim at the bottom. OpenAI admin = API org $ (`OPENAI_ADMIN_KEY`; `OPENAI_ORG_ID` is env-only), Anthropic admin key (`ANTHROPIC_ADMIN_KEY`) = Claude API org $, Claude subscription is opt-in local OAuth (plan-wide weekly, and 5H only when the payload carries a `five_hour` meter — plans without a 5-hour limit send none and the window is left out, never shown idle; plus the Fable model's scoped weekly limit as its own `claude-fable` feed — one shared payload fetch; other per-model and extra-usage windows are deliberately not shown), Codex is opt-in `CODEX_USAGE=1` reading `~/.codex/auth.json` and GET chatgpt.com/backend-api/wham/usage (windows keyed by `limit_window_seconds`; never refresh that token — OpenAI rotates refresh tokens and replay revokes the family), OpenCode Go is opt-in `OPENCODE_API_KEY` (`oc_sk_…`) → GET opencode.ai/zen/go/v1/usage, whose rolling/weekly/monthly percents ride the hour/day/week slots as 5H/W/M, Kimi Code uses Moonshot `sk-kimi-` / `MOONSHOT_API_KEY` for Code plan %, Kimi API uses `MOONSHOT_PLATFORM_KEY`, Z.ai is coding-plan % (`ZAI_API_KEY`; `GLM_API_KEY` is an alias), Grok needs `xai-token-` management key + team id (API prepaid $); SuperGrok/X Premium is a separate feed — opt-in `GROK_USAGE=1` reading the local `grok login` (`~/.grok/auth.json`, token nested under a `https://auth.x.ai::<id>` wrapper as `.key`), primary source the gRPC-web POST grok.com/grok_api_v2.GrokBuildBilling/GetGrokCreditsConfig (weekly `credit_usage_percent` float at proto path [1,1], reset at [1,5,1]; proto3 omits 0%), with cli-chat-proxy.grok.com/v1/billing dollars as the metered fallback; never refresh the token, Cursor is opt-in `CURSOR_COOKIE` (WorkosCursorSessionToken) — the plan meter is GET /api/usage-summary `totalPercentUsed` (legacy fast-request caps are the fallback), carried in the week slot with code "M" and resetAt at the billing-cycle end. Collectors label their real windows via window `code` ("5H", "M", "BAL"); unmetered windows are omitted from the device roster. `DEVICE_TOKEN` (env-only) gates read GETs when set; mutations need an admin session or `QUOTA_TOKEN`. Antigravity is opt-in `ANTIGRAVITY_USAGE=1` (tested with agy 1.5.13): it spawns the official `agy -p /usage --output-format json` by absolute path (`AGY_BIN` must be absolute; Windows prefers `%LOCALAPPDATA%\agy\bin\agy.exe`), with no shell, stdin closed, an empty temp cwd and an allowlisted env, and reads `command.data.groups[].buckets[]` — ids `gemini-5h`/`gemini-weekly` → `antigravity`, `3p-5h`/`3p-weekly` → `antigravity-3p` (exact group names are the fallback; model-scoped buckets like Argon are excluded), 5h → hour slot "5H", weekly → week; used = (1 − remaining_fraction) × 100 (absent = 0 left; malformed or missing reset_time drops the bucket). Only a SUCCESS `usage` envelope with zero turns and all five token counters zero is trusted; any other outcome after launch pauses the collector until an admin chooses Try again (`POST /api/reporters/retry`), the flag is toggled or the process restarts. Finding, launching, judging and parsing agy live in `scripts/reporter.mjs`, which the server imports and which also runs alone on another computer (`POST /api/readings`, per-reporter hashed tokens in `src/lib/reporters.ts`, newest reading wins); its pause is a file taken before each launch. After editing it run `cp scripts/reporter.mjs public/reporter.mjs` (a test compares them). Hosts without agy keep both feeds off the roster. Ollama Cloud (`OLLAMA_API_KEY`), ElevenLabs (`ELEVENLABS_API_KEY`), GitHub Copilot (`COPILOT_USAGE_TOKEN`), OpenRouter (`OPENROUTER_API_KEY`) and DeepSeek (`DEEPSEEK_API_KEY`) use published APIs; each collector's header comment has the doc URL and response shape, and none has been run against a real account. New default feeds go at the end of `DEFAULT_FEEDS`. Never read agy's keyring or ~/.gemini and never call Google's endpoints directly. Do not scrape the ChatGPT web app or Gemini Workspace.
- Collector health: every adapter error or skip carries a `code` (`HealthCode` in `src/lib/types.ts`); titles, fixes and `PROVIDER_ACCESS` (add new providers there) live in `src/lib/collectors/health.ts`, backoff and change detection in `schedule.ts`. Classify from HTTP status and provider error types, not message text. Never put a credential in `detail`.
- Firmware renders portrait 240×320 (`SCREEN_ROT 0`; use 2 if the case flips the panel).
- Usage history is `STORE_DIR/history.jsonl` (`src/lib/history.ts`, line format at the top): written after each collect and ingest, 90 days, thinned to hourly peaks after 7, never in demo mode, and it never fails a collect. New optional store settings need a strict parser (throw `SettingError`), a default that leaves the store and the device payload unchanged, a guard in `migrateStore`, and an entry in `src/lib/backup.ts`, whose file is an explicit field list so no credential can enter it.

## Stabilization · 2026-12-25

- These access rules supersede the general GET guidance above. Detailed snapshots, history and collector status always require a session or a device/admin token. Only the compact display, eligible firmware downloads and aggregate health retain optional device auth. Set TRUST_PROXY=1 only behind a trusted proxy.
- Alert decisions live in alert-transitions.ts, configuration transformations in config-patch.ts and the firmware web updater in firmware/src/web_update.inc. Keep quota calculation in quota-core.ts and serialization in device-payload.ts. Preserve raw prepaid balances and omit unknown reset countdowns. Publish store mutations only after a successful rename.
- Use npm run smoke for passive checks. Use npm run build and npm run smoke:integration in an isolated checkout for writes. See docs/upgrading.md for deployment. MONITOR_ORIGIN opts into local unattended polling.
- Local verification uses jsdom 27.4.0 (dev), PlatformIO 6.2.0 and esptool 5.7.0 (isolated Python environment). The 0.8.1 firmware requires physical rollback, quiet-hours and display acceptance before release. A successful build does not establish a deployment.

### Web rollout · 2026-12-25

Server 0.2.0 includes the stabilization changes from 52e85fa. Verify the deployed revision in Settings → Device → Server diagnostics. Keep the previous build and dependencies outside the checkout during the switch. Do not copy live store files. Check the display, anonymous diagnostic denial and authenticated smoke tests after startup. Firmware rollout remains separate.

### Reliability · 2026-12-26

- The deployment uses MONITOR_ORIGIN at its numeric LAN listener. The background collector ran at startup before the board reported. Check Settings → Device and passive health after restarts.
- The independent usage-monitor-watch.timer user unit runs scripts/health-watch.mjs every minute. It uses aggregate health only and sends local desktop notices after two matching samples. Inspect with `systemctl --user status usage-monitor-watch.timer` and `journalctl --user -u usage-monitor-watch.service`. See docs/alerts.md before requiring a device token.
- The observed SuperGrok CLI login expired six hours after it was saved. Use the official CLI to sign in interactively. Do not automate token renewal or suppress the failure. The 0.5.4 board still needs coordinated setup before requiring DEVICE_TOKEN.

### Reliability destination correction · 2026-12-26

Telegram is the preferred reliability destination. Use `bash scripts/setup-telegram-watch.sh` locally with hidden prompts. Until the test succeeds, the desktop watcher stays active. The bot credentials are private systemd credentials, separate from quota settings. Never print them or add them to Git.

### Telegram active · 2026-12-26

The reliability watcher now uses the existing TreeBot bot, home chat and topic. Telegram accepted the test and one degraded notice. Repeat checks suppressed duplicates. Desktop notifications are off. The watcher has its own private credential files and needs no Hermes process. Repeat setup with --with-topic after a bot or destination change.

### Daily usage and Telegram quotas · 2026-12-26

Daily budgets use browser-local midnight and each fresh percentage meter’s own reset in insights.ts. They are advisory and do not change the device wire format. The server can load the existing watcher’s Telegram destination via systemd credentials. Preserve the topic in delivery and retry identity. Warnings are opt-in per installation. Keep new-install defaults unchanged.

### Telegram guidance · 2026-12-26

Optional morning, evening and forecast messages use telegram-brief.ts on the existing alert queue. Persist daily and per-meter marks only after Telegram accepts. Keep all three defaults off. Use isolated fixture tests in alert-events.test.ts and insights.test.ts. No new credentials or timer. See docs/alerts.md for server-local times and quiet hours.

### Subscription review · 2026-12-26

Use subscriptions.ts and quota-cycles.ts for the admin report and weekly Telegram advice. Prices are optional integer USD cents on the parent feed, included in settings backups and excluded from device and snapshot payloads. The optional Monday report sends prices to the selected topic. Keep telegramWeekly off by default. Run npm test and isolated smoke:integration for price edits and access controls.

### Forecasts on long limits · 2026-12-27

In insights.ts a half-hour burst (`fullAt`) decides a window longer than a day only within BURST_REACH (3 hours). Replaying recorded weekly limits, the burst fit overshot almost every time and spent the one Codex warning of the week at 3% used. Telegram early-warning marks now hold the predicted time, not the reset, so a wrong estimate can be followed by a right one. Repeat the comparison on longer history before loosening either rule.

### Second watcher on the Orange Pi · 2026-12-28

`usage-monitor-remote-watch.timer` on `orangepi` runs a copy of scripts/health-watch.mjs every two minutes with REACHABILITY_ONLY=1, and reports to the same Telegram topic only when the monitor cannot be reached. Units are in deploy/. The script and the three credential files there are copies, so repeat the copy after changing either. See docs/alerts.md. The outage and recovery logic was exercised against a closed port and Telegram delivery was tested. A real host outage has not been.
