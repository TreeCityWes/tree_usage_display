# TreeCity.Dev Usage Monitor

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

An AI usage monitor for your desk: a little display that shows how much of your AI subscriptions you've burned through — OpenAI, Claude, Kimi, Z.AI, Grok, Cursor — at a glance, without opening six dashboards.

It's a Next.js server that collects usage from your own accounts, plus firmware for an ESP32 LCD panel that shows the result. The device and web preview poll the server; those requests trigger background collection when provider readings are due for refresh.

The display includes a clock that ticks once per second, touch navigation through individual providers, portrait and landscape layouts, and a steady status light. A provider with one tracker uses the full available bar width; two trackers share it.

## Hardware (optional)

You don't need a physical display — `npm run dev` gives you the same view in a browser. If you want the desk gadget:

- A **"Cheap Yellow Display" (CYD)** dev board — ESP32 + built-in 2.8" 240×320 ILI9341 LCD, sold under various names on AliExpress/Amazon for around $10. This project targets the **USB-C variant with an inverted panel** (board id `ESP32-2432S029`); see [firmware/README.md](firmware/README.md) if you have a different CYD revision.
- A USB data cable (also used to flash it; a charging-only cable will not work).
- 2.4 GHz Wi-Fi (the ESP32 has no 5 GHz radio).

A case is optional but nice. Two 3D-printed models we've used and liked (both fit the 2.8" CYD family — they're listed for the micro-USB `2432S028`, and the USB-C `S029` shares the shell, so double-check the USB cutout position against your board):

- [Snap-fit CYD case](https://makerworld.com/en/models/2233508-case-nerdminer-esp32-2432s028-snap-fit-cyd-2-8#profileId-2430391) (MakerWorld)
- [Parametric screw-less case](https://makerworld.com/en/models/2342039-cyd-e32r28t-case-parametric-screw-less-support-fre#profileId-2560109) (MakerWorld, support-free)

Both portrait and landscape stands work — orientation is a `/config` toggle, not a firmware choice.

## Quick start

**1. Start the server** — with Docker:

```bash
git clone https://github.com/TreeCityWes/tree_usage_display.git
cd tree_usage_display
docker compose up -d       # binds 0.0.0.0:43127; state lives in the monitor-data volume
```

Claude and Codex collectors read `~/.claude` / `~/.codex` on the host — they won't see those logins inside Docker unless you bind-mount the home dirs. API-key feeds (OpenAI, Kimi, Z.AI, Grok, Cursor cookie, Anthropic admin) work fine via `/config` or env.

…or straight from the checkout:

```bash
npm install
npm run dev                # binds 0.0.0.0:43127
```

**2. Claim it.** Open `http://127.0.0.1:43127` — the first visit asks for the one-time **setup code** the server printed in its terminal (Docker: `docker compose logs`) and a new admin password (see [Security model](#security-model)), then shows the same layout the hardware renders, live in your browser. Visit `/config` to set the display title and paste in provider credentials (stored server-side in `data/secrets.json`, never in git).

For a first check without provider credentials, turn on **demo mode** in `/config` and return to the dashboard. The preview plays a 64-second showreel with a **DEMO** label: one API budget climbs through warn and crit, resets, and loops, while three others drift. After the board joins the server, it shows the same showreel. Turn demo mode off when you want live readings.

**3. Flash the display** (skip if you're staying browser-only). To build from a fresh checkout, run these commands on the computer you will use to flash the board:

```bash
python -m pip install platformio "esptool>=5,<6"
npm run firmware:bundle
npm run flash -- --dry-run # check the image and flashing command
npm run flash              # connect the board by USB and follow the BOOT instructions
```

`npm run flash` uses a prebuilt image from `public/firmware/` (a release download, or `npm run firmware:bundle` if you have PlatformIO and esptool) and tells you when to hold the BOOT button. This installs the OTA partition layout. Future updates can arrive over Wi-Fi once you configure an OTA password. Factory images are for initial setup and can erase saved device settings; use the app image for OTA updates.

**Or flash from the browser, with nothing to install.** The `flasher` workflow builds the firmware from a clean checkout and publishes a one-button install page ([ESP Web Tools](https://esphome.github.io/esp-web-tools/)) to GitHub Pages. To turn it on, set **Settings → Pages → Source** to **GitHub Actions**, then run the workflow from the Actions tab. Open the page in Chrome or Edge on a computer, plug in the board and click **CONNECT & INSTALL**. To preview it locally, run `npm run firmware:bundle && npm run flasher:site`, then `npx serve dist/flasher-site`. The script refuses to package an image if `firmware/include/secrets.h` exists, because that file would put your Wi-Fi password in a public download.

**4. Point it at the server.** The freshly flashed display broadcasts a Wi-Fi network called **`USAGE-MONITOR-XXXX`**. Join it, and the captive portal that pops up asks for your Wi-Fi and the server's address — no code editing, no config files. Details in [firmware/README.md](firmware/README.md), including the developer path (PlatformIO, `secrets.h` pre-seeding, OTA uploads).

For an optional end-to-end API check, run `npm run smoke` against a disposable test instance (`SMOKE_BASE` adjusts the target). Its write checks create a manual `SMOKE` feed and do not remove it, so avoid running it against your everyday dashboard. After the admin password is claimed, mutating smoke checks need `QUOTA_TOKEN` set (sent as `X-Quota-Token`).

**Controls on the device:** tap the screen to open the first provider, advance through each provider, and return to the overview. Holding a finger advances only once. Short-press BOOT to cycle all overview and detail pages; hold BOOT for about a second to toggle auto-rotate. A tap or BOOT press during quiet hours wakes the display first. See [device controls](firmware/README.md#controls) for reset behavior.

**`ALERT n`** counts feeds at warning or critical usage. It clears when refreshed usage falls below their warning thresholds; it is not an unread-message badge. The default warning/critical thresholds are 70%/90% and can be changed per feed in `/config`.

## An old phone as the server and main display

An old Android phone from a drawer can replace the PC: it runs the server and shows a full-screen display, and the CYD polls it like any other server.

**1. Build the bundle** on your computer (Next.js has no build tools for Android, so the phone only runs the finished server):

```bash
npm install
npm run phone:bundle       # -> dist/usage-monitor-phone.tar.gz (about 5 MB)
```

**2. Run it on the phone.** Install [Termux](https://f-droid.org/packages/com.termux/) from F-Droid (the Play Store build is out of date), copy the `.tar.gz` to the phone's Download folder, then in Termux:

```bash
pkg update && pkg install nodejs-lts
termux-setup-storage                     # allow access, then:
cp ~/storage/downloads/usage-monitor-phone.tar.gz ~
tar xzf usage-monitor-phone.tar.gz
sh usage-monitor/start.sh
```

Open `http://localhost:43127` in Chrome on the phone and claim it with the setup code Termux printed. Settings, keys and the password live in `~/usage-monitor-data`, outside the app folder, so unpacking a newer bundle keeps them. Optional environment variables go in `~/usage-monitor-data/.env`.

**3. Open the display.** `http://localhost:43127/display` is a full-screen view of the same feed the CYD shows: every provider on one screen as ring gauges, in the theme set in `/config`. In Chrome's menu, **Add to Home screen** turns it into an icon that opens full screen in landscape. While it is open it:

- keeps the screen on (Screen Wake Lock; browsers only allow this on `localhost` or HTTPS, which is why the phone opens its own server as `localhost`),
- shifts the layout a few pixels every two minutes so a static image doesn't burn into an OLED screen,
- goes nearly black during the quiet hours set in `/config`, like the CYD's backlight.

Tap the screen for **Full screen** and **Keep screen on** buttons. Other devices can open `http://<phone-ip>:43127/display` too.

**4. Point the CYD at the phone.** In the CYD's setup portal, enter the phone's IP address as the server. Give the phone a fixed address (a DHCP reservation in your router) so the CYD keeps finding it.

**Keep it running:** in Android settings, turn off battery optimisation for Termux and keep the phone on its charger. `start.sh` takes a Termux wake lock so Android doesn't suspend the server. An old battery that has been charging for months can swell, so check the phone now and then and remove the battery if you can.

API-key providers work the same on the phone. The Claude, Codex and SuperGrok subscription collectors read CLI logins (`~/.claude`, `~/.codex`, `~/.grok`) from the home folder of whoever runs the server, so on the phone they only work if you have signed in to those CLIs inside Termux.

## The `/config` page

Display preferences and provider credentials can be managed from the browser at `/config`:

- Set the display title shown on the header.
- Pick the **orientation** — portrait 240×320 (the default) or landscape 320×240. The device rotates on its next poll; no reflash.
- Rename/relabel individual feeds, and set each one's warn/crit alert percentages (70/90 by default). Feed cards are grouped under the same SUBSCRIPTION/API headings as the device's roster pages; manual feeds can be moved between pages.
- Flip on **demo mode** for a screen recording: the device and the preview play the showreel (four published-API dollar feeds, one climbing to crit and resetting every 64 s) while your real numbers keep being collected in the background, untouched. Turning demo on restarts the story from the top. Tick **FULL ROSTER (QA)** to see every configured feed with fake values instead, for checking layouts.
- Set **quiet hours** — the device dims between two local times (a start after the end wraps past midnight).
- Paste in provider credentials — stored in a gitignored local file, never committed, never sent anywhere except the provider's own API.
- **Update the display's firmware over Wi-Fi** (FIRMWARE UPDATE): pick the app `.bin`, see the server's checks, then send it with the board's OTA password. No USB cable, no PlatformIO on this machine. See [web firmware updates](firmware/README.md#web-firmware-updates-from-config).
- Set up **alerts** (Settings, Alerts): a message to Discord, Slack, ntfy, Telegram or any JSON webhook when a feed goes critical and when it recovers. Warnings, limit resets, feeds that stop reporting, reminders and holding messages through quiet hours are opt-in. A Test button shows the real delivery result, and the last 50 alerts are kept in `data/alerts.json`. Addresses can also be set as `WEBHOOK_URL`, `WEBHOOK_URL_2`, `WEBHOOK_URL_3`, or `TELEGRAM_BOT_TOKEN` with `TELEGRAM_CHAT_ID`. The server only ever POSTs to them, does not follow redirects, and refuses link-local and cloud metadata addresses; LAN addresses are fine. For your own ntfy server write `ntfy://host:port/topic` (`ntfys://` for https).

The device also shows a burn-rate ETA (`FULL ~3:40PM`) when a meter is rising fast enough to hit its limit before the window resets, and marks a feed with `!` when its collector has gone quiet for ten minutes.

Environment variables (`.env.example`) still work for unattended services. Server access tokens remain environment-only. The device's Wi-Fi settings and OTA password belong to its setup portal, not `/config`. The web admin password alone cannot install firmware: the FIRMWARE UPDATE panel asks for the board's OTA password each time, and the board checks it. See [OTA updates](firmware/README.md#ota-updates-after-provisioning).

## Stream overlay for OBS

Open `/overlay/studio` (also linked from Settings, Display) to build an overlay: pick a layout, preview it over sample pictures, and copy the address and size into an OBS **Browser** source. It needs OBS 31 or newer.

`/overlay` draws on a transparent page. Options go in the address, and an unknown value falls back to the default:

| Option | Values |
| --- | --- |
| `layout` | `bar` (default), `rail`, `corner`, `ticker`, `meter` |
| `theme` | A palette key such as `amber` or `meridian-bone`, or nine `rrggbb` roles joined with `-`. Default: the display's palette |
| `feeds` | Feed ids in order, such as `codex,claude`. Default: the display's subscriptions |
| `bg` | `transparent` (default), `soft`, `solid` |
| `align` | `top`, `bottom`, `left`, `right`, `center` or a corner such as `top-left`, where the layout allows it |
| `scale` | `0.5` to `3` |
| `safe` | Canvas the margins are for: `1080` (default), `1440`, `2160`, or `off` for a source cropped to the overlay |
| `rotate` | Seconds per plan on `corner`, `ticker` and `meter`, or `off` |
| `names`, `alerts` | `on` (default) or `off`. `alerts` are the short callouts for a threshold passed or a limit reset |
| `motion` | `auto` (default, follows the computer's reduced-motion setting), `full`, `off` |

The overlay shows percentages and reset times from `/api/device`, never dollar amounts. If you set `DEVICE_TOKEN`, add `:root { --device-token: "..."; }` to the source's **Custom CSS** in OBS. The page sends it as a header, so it never appears in an address. OBS stores it as plain text in the scene collection; use `DEVICE_TOKEN` there, never `QUOTA_TOKEN`.

The original overlay at `/obs-treehouse-usage/treehouse-usage.html` still works as before, but it cannot send a token.

## Supported providers

Every feed is opt-in and reads **only your own account's usage** with **your own credentials**. Nothing is scraped from the ChatGPT web app or Gemini Workspace (no usable API exists for either without automating a logged-in browser, which this project avoids). The Codex feed reads the same usage endpoint the `codex` CLI's own `/status` uses, via the login already on your machine.

Feeds are split across two device pages: **SUBSCRIPTION** (plan meters — the quota you burn through) and **API** (pay-per-use org spend and prepaid balances). Collector feeds without a credential are simply left off the device and dashboard — no ghost rows — while their cards stay on `/config` ready for a key.

| Provider | Page | What it shows | Where the credential comes from |
| --- | --- | --- | --- |
| Claude | SUB | Plan-wide weekly % used (plus the 5-hour meter on plans that still have one) | Your local `claude` CLI login (`~/.claude/.credentials.json`); opt-in via `CLAUDE_USAGE=1` |
| Claude Fable | SUB | The Fable model's own weekly limit % (plus its 5-hour meter when the plan exposes one) | Same local `claude` CLI login and `CLAUDE_USAGE=1` opt-in as the Claude feed — one payload, two feeds |
| Codex | SUB | ChatGPT plan's Codex 5-hour and weekly % used (Pro reports weekly only) | Your local `codex` CLI login (`~/.codex/auth.json`, signed in with ChatGPT); opt-in via `CODEX_USAGE=1`. Never refreshes the token — run `codex` once if it expires |
| Kimi Code | SUB | Code plan 5-hour/weekly % | `sk-kimi-` membership key from `kimi.com/code/console` (`MOONSHOT_API_KEY`) |
| Z.AI | SUB | GLM coding-plan 5-hour/weekly % | API key from your Z.ai coding-plan console |
| Antigravity Gemini | SUB | Google AI plan's Gemini models pool: 5-hour and weekly % used, with reset times | The official `agy` CLI's own `/usage` command (tested with agy 1.5.13), run on the server host, so agy must be installed and signed in there; opt-in via `ANTIGRAVITY_USAGE=1`, and `AGY_BIN` (an absolute path to `agy`, or `agy.exe` on Windows; a `.cmd` shim cannot be started) if it is not found. Never reads agy's login or calls Google directly. If agy is on another computer, add that computer in settings instead (see [Readings from another computer](#readings-from-another-computer)). With neither, the feeds stay off the roster. Single-model caps such as Gemini 4 Argon's weekly limit are not shown |
| Antigravity partner models | SUB | The same plan's partner-models pool (Antigravity's Claude and GPT models): 5-hour and weekly % used, with reset times | Same `agy /usage` run and `ANTIGRAVITY_USAGE=1` opt-in as the Gemini feed: one run, two feeds |
| Cursor | SUB | Included-usage % for the current billing month | Your own `WorkosCursorSessionToken` browser cookie, copied while logged into `cursor.com` |
| Ollama Cloud | SUB | % of the plan's monthly credits (5-hour and weekly % on plans from before monthly credits) | API key from `ollama.com/settings/keys` (`OLLAMA_API_KEY`) |
| ElevenLabs | SUB | % of the plan's credits, with the refill date | API key from `elevenlabs.io/app/developers/api-keys` (`ELEVENLABS_API_KEY`); a restricted key needs read access to User |
| GitHub Copilot | SUB | Month-to-date $ of Copilot credits used, against a budget you set to your plan's allowance ($15 Pro, $70 Pro+, $200 Max). Only a plan you pay for yourself, not an organization seat | Fine-grained token with the Plan account permission, read-only (`COPILOT_USAGE_TOKEN`) |
| OpenAI | API | API org spend (day/month $) | Admin API key — `platform.openai.com/settings/organization/admin-keys` (not a `sk-` inference key) |
| Claude API | API | Anthropic org cost report (day/month $) | Admin API key (`sk-ant-admin-…`) from the Claude Console — `ANTHROPIC_ADMIN_KEY` |
| Kimi API | API | Moonshot Open Platform prepaid balance ($ left) | Open Platform key from `platform.moonshot.ai` (`MOONSHOT_PLATFORM_KEY`; a legacy non-code key in `MOONSHOT_API_KEY` also works) |
| Grok (xAI) | API | Prepaid usage / balance | Management key + team id from `console.x.ai` (`xai-token-...`, not an inference key) |
| OpenRouter | API | Prepaid credits ($ left) | API key from `openrouter.ai/settings/keys` (`OPENROUTER_API_KEY`); organizations need a management key |
| DeepSeek | API | Prepaid balance ($ left; accounts holding yuan are not metered) | API key from `platform.deepseek.com/api_keys` (`DEEPSEEK_API_KEY`) |

## Readings from another computer

Antigravity's limits can only be read where Google's `agy` is installed and signed in. If that is not the server, let that computer report them:

1. In settings, under **Where Antigravity is read**, choose **Add a computer** and paste the command it shows on that computer. It needs Node.js 20 or newer. The command downloads `reporter.mjs` from your server, saves the address and token in a file only you can read, and sends the first report.
2. Run `node reporter.mjs --install` there. It prints, and does not run, the commands that check every five minutes with Task Scheduler, launchd or a systemd user timer.

The reporter runs `agy` under the same rules as the server does. After a run that was not a free `/usage` result it leaves agy alone, even across restarts, until you run it once with `--resume`. Each computer has its own token, which can send Antigravity readings and nothing else, is stored on the server only as a hash, and stops working when you revoke it. Over plain `http://` the token crosses your network unencrypted. If the server also has agy, the newest reading is shown. `--dry-run` shows what would be sent, and `--help` lists the rest.

## Unofficial APIs — use at your own risk

Nine collectors use published APIs: **OpenAI** (organization costs), **Claude API** (Anthropic Admin cost report), **Grok** (xAI management API), **Kimi API** (Moonshot balance), **Ollama Cloud** (balance), **ElevenLabs** (subscription), **GitHub Copilot** (billing usage), **OpenRouter** (credits) and **DeepSeek** (balance). The last five were built from the vendors' documentation and have not been checked against a real account yet. The rest talk to **undocumented endpoints** that aren't part of any published API:

- **Claude subscription, Codex, SuperGrok** reuse the login that the vendor's own CLI saved on your computer.
- **Cursor** reuses your browser session cookie.
- **Antigravity** runs the official `agy` CLI's `/usage` command; the command is official but its JSON output is not a documented API. It runs agy with no shell, no stdin, an empty working folder and none of the server's other keys. A run is trusted only if it is a clean `/usage` result reporting zero turns and zero tokens; anything else (a timeout, an error, unfamiliar output) pauses the collector until you choose **Try again** in settings, switch `ANTIGRAVITY_USAGE` off and on, or restart the server, so a misbehaving agy build can cost at most one turn each time. Don't test it from Git Bash, which rewrites `/usage` into a file path.
- **Kimi Code, Z.AI, OpenCode Go** use your API key, but on a usage endpoint the vendor doesn't document.

All of these are opt-in. They:

- can change or break without notice,
- only ever read usage data for your own account (nothing is written, nothing is shared),
- are provided as-is — this is a hobby project, not a supported integration.

If a collector starts failing, check this repo for updates before assuming your account is at risk.

## Security model

The admin surface works like a home router: one admin password, created in the browser on first run, exchanged at login for a session cookie. Machines (the ESP32, your cron scripts) use tokens instead and never see the password.

**First run.** Until a password exists, `/` and `/config` show only a create-password screen (minimum 8 characters) and every mutating API answers `403 setup required` — a half-set-up box is closed, not open. The server listens on your whole LAN, so claiming the password also needs a one-time **setup code** (`ABCD-EFGH`) that the server prints in its terminal at start-up (Docker: `docker compose logs`). Only the person who started the server can see it, so nobody else on the network can claim the monitor first. Wrong codes count against the same per-IP lockout as wrong passwords. The password is stored as a salted scrypt hash in the gitignored `data/auth.json`; to change it, use the current one in the browser; to reset a forgotten one, stop the server and delete that file. If that file is damaged or unreadable, the server does **not** reopen setup: sign-in and every admin API answer an error that says to restore or delete the file.

**Sessions.** Logging in sets an `HttpOnly; SameSite=Strict` cookie (256-bit random id, `Secure` when served over HTTPS). Sessions live in server memory with a 7-day sliding expiry, so a server restart logs every browser out — by design. **Stay signed in** decides whether the cookie outlives the browser window. Changing the password ends every other session, and signing out everywhere ends them all. LOG OUT in the nav kills the session server-side.

**What each endpoint requires:**

| Endpoint | Requires |
| --- | --- |
| Mutations (`/api/config` + `/secrets` + `/backup`, `/api/ingest`, `/api/collect` POST, `/api/alerts/test`), `GET /api/config` and `GET /api/alerts` | session cookie **or** `X-Quota-Token: $QUOTA_TOKEN` |
| `/api/auth/password` (change it) | session cookie and the current password; wrong ones count against the sign-in lockout |
| `/api/auth/logout-all` (sign out everywhere) | session cookie **or** `X-Quota-Token: $QUOTA_TOKEN` |
| `/api/reporters` (list, add, revoke) and `/api/reporters/retry` | session cookie **or** `X-Quota-Token: $QUOTA_TOKEN` |
| `POST /api/readings` | a reporter's own token (`X-Reporter-Token`), which opens nothing else; no admin access works here |
| `/reporter.mjs` | open: it is the public script from this repo and holds no secret |
| `GET /api/snapshot`, `GET /api/history`, `GET /api/collect`, `GET /api/health` | session cookie, or open unless `DEVICE_TOKEN` is set (then that token; `QUOTA_TOKEN` also passes) |
| `GET /api/device` | unchanged: open unless `DEVICE_TOKEN` is set — the ESP32 path |
| `/api/firmware` (upload, status, cancel) and `/api/firmware/arm` | session cookie **or** `X-Quota-Token: $QUOTA_TOKEN`; arming also needs the board's OTA password |
| `GET /api/firmware/image` | same as `/api/device` (the board downloads it); the image is not secret |
| `/display` page | no login: it reads `/api/device` like the CYD. With `DEVICE_TOKEN` set it falls back to the browser's admin session |

- `QUOTA_TOKEN` is **machine-only** now: set it for scripts and cron jobs that POST to the API (sent as the `X-Quota-Token` header). Humans use the password. It is env-only on purpose — it guards the config routes, so it can't be set *from* `/config`.
- `DEVICE_TOKEN` (also env-only) gates the read-only `GET`s. Give the firmware the same value via `#define QUOTA_TOKEN` in `secrets.h`. Left unset, reads stay open — the right default for a trusted LAN, and what the device expects out of the box.
- Provider credentials live server-side only (in `.env`/`.env.local`, or in `secrets.json` via `/config`). The ESP32 firmware holds zero API keys — it only ever `GET`s the rendered numbers.
- Everything the server persists — `store.json`, `secrets.json`, `auth.json` — lives in `data/` (the `/data` volume under Docker). **Backups of that directory contain your provider credentials and password hash**; treat them like the keys themselves.

**Hardening baked in:** every request's `Host` header is checked — IP addresses, `localhost`, and Tailscale `*.ts.net` names pass; any other DNS name is refused with a 403 unless you list it in `ALLOWED_HOSTS` (comma-separated). That blocks DNS-rebinding attacks, where a malicious page tricks your own browser into talking to `http://192.168.x.x` under a hostile hostname. Browser-originated writes must come from the same origin and carry `Content-Type: application/json` (remember that header in your `curl -X POST` scripts; the one exception is the firmware upload, which must be `application/octet-stream` and may be up to the 1.9 MB update-slot size instead of 256 KB), login attempts are rate-limited per IP (5 free tries, then doubling delays up to 15 minutes), password and token comparisons are constant-time, and every response carries a conservative CSP plus `X-Frame-Options: DENY` and `nosniff`.

## Running it beyond your LAN

Plain HTTP is fine between two machines on your own network. Over the internet it is not: anyone on the path can read your usage numbers and capture your session cookie or machine token. Your provider API keys never leave the server in any case. In order of preference:

1. **Tailscale / WireGuard (recommended).** Put the server and your devices on an overlay network and keep using plain HTTP with the server's tailnet IP as `QUOTA_HOST`. No config changes — tailnet IPs and `*.ts.net` names pass the Host check out of the box, encrypted end to end, nothing exposed publicly.
2. **VPS behind a TLS reverse proxy.** Run the server on the VPS bound to localhost, put [Caddy](https://caddyserver.com/) (or nginx + certbot) in front for HTTPS, add your domain to `ALLOWED_HOSTS` (the Host check refuses unknown DNS names), set `TRUST_PROXY=1` so login rate-limiting keys on the real client IP the proxy forwards, and set `DEVICE_TOKEN` so reads are gated. Make sure the proxy forwards `X-Forwarded-Proto: https` (Caddy does by default) so session cookies are marked `Secure`. In the firmware's `secrets.h`: point `QUOTA_HOST`/`QUOTA_PORT` at the proxy (usually `443`), set `#define QUOTA_TLS 1`, `#define QUOTA_TOKEN` to the device token, and ideally pin the proxy's root CA with `#define QUOTA_TLS_CA` (without a pin the link is encrypted but the server's identity is unverified).
3. **Never raw port-forward the plain-HTTP port.** A password or token without TLS only stops drive-by scanners — it does not survive an eavesdropper.

With `DEVICE_TOKEN` set, a logged-in browser still sees the dashboard normally (the session passes the read guard); only sessionless clients — the ESP32, `curl` — need the token, sent strictly as a header (`curl -H "X-Quota-Token: …" https://…/api/snapshot` to verify; there is deliberately no `?token=` query form — URLs land in access logs and browser history).

One sharp edge to know: `/config` saves the whole feed roster on each edit, last write wins — two browser tabs editing at once will silently overwrite each other. One tab at a time.

## Troubleshooting

- **`Wrong boot mode detected (0x13)` while flashing:** the board didn't enter download mode. Hold **BOOT**, tap **RESET**, keep holding BOOT until the flasher prints `Connected`, then release.
- **Flash succeeds but nothing happens / wrong COM port:** check Device Manager (Windows) or `ls /dev/tty.*` (macOS) / `ls /dev/ttyUSB*` (Linux) for the CH340 USB-serial port, and pass it explicitly, e.g. `pio run -e cyd -t upload --upload-port COM4`.
- **Display shows `LINK DOWN` / `http -1`:** the companion server is unreachable — confirm `npm run dev` is running, the server host saved in the device's setup portal (or `QUOTA_HOST` in `secrets.h`, if you build with one) matches this machine's current LAN IP, and that your firewall allows inbound TCP `43127`. To change the saved host, factory-reset the board (hold BOOT 10 s) and run setup again.
- **A feed is out of date:** `GET /api/health` (and the dashboard) says which provider stopped, since when, why, and what to do. A failing provider is tried again after 1 to 10 minutes and then less and less often, up to every 30 minutes; a changed key, opt-in or CLI login is tried at once. `POST /api/collect?source=<id>` checks one provider now. For an uptime monitor, `GET /api/health?strict=1` answers 503 while any provider needs attention.
- **A feed shows `WAITING` / `--`:** its credentials are set but the collector has not had a good reading yet. Check the feed's status on `/config`; numbers appear after the first successful collection.
- **`npm run typecheck` fails on a fresh clone with `Cannot find name 'LayoutProps'`:** Next.js hasn't generated its route types yet — run `npx next typegen` (or `npm run dev`/`npm run build` once) first.
- **Dev-server warnings about cross-origin requests when browsing from another machine:** the dev server only trusts origins it knows. Start it with yours listed: `ALLOWED_DEV_ORIGINS=192.168.1.90 npm run dev`. (Production builds and the Docker image don't need this.)

## License

[MIT](LICENSE) © 2026 TreeCity ([treecity.dev](https://treecity.dev))

Third-party libraries keep their own licences. See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
