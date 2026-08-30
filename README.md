# LimitRig

Desk-mount quota monitor for a **Sunton ESP32-2432S029** Cheap Yellow Display (USB-C, 320×240 inverted ILI9341). It shows hourly, daily, and weekly caps and redraws every 5–10 seconds.

Skin is **P3 amber CRT**. Palette lives in `src/lib/theme.ts`; firmware `COL_*` macros in `firmware/src/main.cpp` must stay in lockstep.

This repo is the companion server, a 1:1 LCD preview, and the firmware the board flashes.

## What you get

- Live 320×240 phosphor panel (hero feed + H/D/W gauges)
- Auto-focus on the worst window (70% warn, 90% critical)
- Server-side collectors for OpenAI API spend, Claude Code, Kimi Code, Z.ai GLM Coding Plan, and xAI prepaid
- `POST /api/ingest` if you want to count usage yourself
- PlatformIO firmware that paints the same layout over Wi-Fi

The ESP32 never sees provider keys. It only `GET`s `/api/device` on your LAN.

## Run locally

```bash
npm install
cp .env.example .env   # fill only the keys you have
npm run dev            # binds 0.0.0.0:43127
```

Open [http://127.0.0.1:43127](http://127.0.0.1:43127). The preview polls `/api/device` on the same interval the ESP32 uses. Keep this process running whenever the desk display should be live.

```bash
npm test
npm run typecheck
npm run lint
```

## Live collectors

Copy `.env.example` → `.env` (or `.env.local`). Restart `npm run dev`, then **Collectors → Refresh now**. Missing keys are skipped, not fatal. Do not prefix any of these with `NEXT_PUBLIC_`.

| Feed | Env | What it actually measures |
| --- | --- | --- |
| OpenAI | `OPENAI_ADMIN_KEY` | API **org spend** (admin key, not `sk-`). Not ChatGPT Plus/Codex remaining %. |
| Claude | `CLAUDE_USAGE=1` | 5h / 7d % from the local Claude Code login (`~/.claude/.credentials.json`). Undocumented; opt-in. |
| Kimi | `MOONSHOT_API_KEY` | `sk-kimi-` Code membership → 5h / week %. Open Platform keys → remaining USD. |
| Z.ai | `ZAI_API_KEY` | GLM **coding plan** 5h / week %. Not pay-as-you-go API credits. |
| Grok | `XAI_MANAGEMENT_KEY` + `XAI_TEAM_ID` | Management key (`xai-token-…`), not an `xai-` inference key. Prepaid USD. |
| Gemini | — | Workspace Gemini has no remaining-% API. Skipped. |

Collectors run at most every 3 minutes. USD feeds (OpenAI, Grok, Open Platform Kimi) use the hour/day/week **dollar caps** you set on the Bench.

## Talk to the board

```
GET /api/device
```

```json
{
  "i": 8000,
  "t": "18:52:08",
  "a": 1,
  "auto": true,
  "focus": "zai",
  "h": {
    "id": "zai",
    "n": "Z.AI",
    "u": "%",
    "c": "#e8c9a0",
    "w": [
      { "k": "H", "u": 1, "l": 100, "p": 1, "lv": "ok" },
      { "k": "D", "u": 0, "l": 100, "p": 0, "lv": "ok" },
      { "k": "W", "u": 5, "l": 100, "p": 5, "lv": "ok" }
    ]
  },
  "s": [{ "id": "kimi", "n": "KIMI", "p": 23, "lv": "ok" }]
}
```

Mutating routes (`/api/ingest`, `/api/feeds`, `/api/settings`, `/api/collect`) honor optional `QUOTA_TOKEN` as `X-Quota-Token`. Device and snapshot GETs stay open.

## Flash the ESP32

See [firmware/README.md](firmware/README.md). Copy `firmware/include/secrets.h.example` → `secrets.h` (gitignored): 2.4 GHz Wi-Fi plus this PC’s LAN IP as `QUOTA_HOST`.

This CH340 board needs **BOOT held** to enter download mode. Windows often needs `PYTHONUTF8=1` so PlatformIO does not crash mid-flash.

If the LCD says `http -1` / `http failed`: the companion is down, `QUOTA_HOST` is stale, or Windows Firewall / a VPN (Twingate) is blocking inbound TCP **43127** (Ethernet set to Public is a common cause).

## Restyle

```
src/lib/theme.ts           web LCD + bezel + bench accents
firmware/src/main.cpp      COL_BG / COL_PHOS / COL_WARN / COL_CRIT
src/app/globals.css        .dark tokens for the Bench cards
src/app/layout.tsx         Oxanium + Share Tech Mono
```

Do not change the 320×240 layout unless you also redraw `firmware/src/main.cpp`.

## Layout

```
src/app/api/device       ESP32 JSON
src/app/api/snapshot     full bench payload
src/app/api/collect      force collector refresh
src/app/api/ingest       usage counter
src/lib/collectors/      server-only provider adapters
firmware/src/main.cpp    TFT_eSPI twin
data/store.json          local state (gitignored)
```
