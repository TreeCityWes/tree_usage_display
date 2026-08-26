# LimitRig

A desk-mount quota monitor for an **ESP32 Cheap Yellow Display** (ESP32-2432S028, 320×240 ILI9341). It tracks hourly, daily, and weekly subscription caps and redraws every 5–10 seconds.

The current skin is **P3 amber CRT**. Palette lives in `src/lib/theme.ts`; firmware colors in `firmware/src/main.cpp` must stay in lockstep.

This repo is the companion server, a 1:1 LCD preview, and the firmware the board flashes.

## What you get

- Live 320×240 phosphor-style panel (hero feed + H/D/W gauges)
- Auto-focus on the worst window (70% warn, 90% critical)
- Seeded feeds: OpenAI, X API, GitHub Actions, Vercel
- `POST /api/ingest` so scripts, webhooks, or cron can count real usage
- PlatformIO firmware that paints the same layout over Wi-Fi

No cloud account is required. Simulation is on by default so the bezel moves immediately.

## Run locally

```bash
npm install
npm run dev
```

Open [http://127.0.0.1:43127](http://127.0.0.1:43127). The preview polls `/api/device` on the same interval the ESP32 uses.

Checks:

```bash
npm test           # vitest unit tests in tests/*.test.ts
npm run typecheck
npm run lint
```

## Talk to the board

The firmware only needs one JSON GET:

```
GET /api/device
```

Compact payload (under 1 KB):

```json
{
  "i": 8000,
  "t": "18:52:08",
  "a": 1,
  "auto": true,
  "focus": "github",
  "h": {
    "id": "github",
    "n": "GH ACT",
    "u": "min",
    "c": "#ffb347",
    "w": [
      { "k": "H", "u": 4, "l": 40, "p": 11, "lv": "ok" },
      { "k": "D", "u": 273, "l": 300, "p": 91, "lv": "crit" },
      { "k": "W", "u": 1100, "l": 2000, "p": 55, "lv": "ok" }
    ]
  },
  "s": [
    { "id": "openai", "n": "OPENAI", "p": 78, "lv": "warn" }
  ]
}
```

### Log real usage

One ingest counts against hour, day, and week:

```bash
curl -s -X POST http://127.0.0.1:43127/api/ingest \
  -H 'content-type: application/json' \
  -d '{"feedId":"openai","amount":12}'
```

Add or reset feeds from the Bench panel, or:

```bash
curl -s -X POST http://127.0.0.1:43127/api/feeds \
  -H 'content-type: application/json' \
  -d '{"label":"Anthropic","short":"CLAUDE","unit":"tok","limits":{"hour":400,"day":8000,"week":40000}}'
```

### Auth (optional)

The server supports opt-in token auth for mutating endpoints (`/api/ingest`, `/api/feeds`, `/api/settings`). Set `QUOTA_TOKEN` when running the server; clients must then send `X-Quota-Token: <token>` (or `?token=`). `GET /api/device` and `GET /api/snapshot` stay open by design.

```bash
curl -s -X POST http://127.0.0.1:43127/api/ingest \
  -H 'content-type: application/json' \
  -H 'X-Quota-Token: mytoken' \
  -d '{"feedId":"openai","amount":12}'
```

With `QUOTA_TOKEN` unset, everything is open, as before.

## Flash the ESP32

Hardware: **Sunton ESP32-2432S028** (Cheap Yellow Display), ~$12–20. You need [PlatformIO](https://platformio.org/) to build and flash; copy `firmware/include/secrets.h.example` to `secrets.h` and fill in your Wi-Fi credentials (and optionally `QUOTA_TOKEN`).

See firmware/README.md for the full flashing guide.

## Restyle

All phosphor colors live in one place:

```
src/lib/theme.ts           web LCD + bezel + bench accents
firmware/src/main.cpp      COL_BG / COL_PHOS / COL_WARN / COL_CRIT
src/app/globals.css        .dark tokens for the Bench cards
src/app/layout.tsx         Oxanium + Share Tech Mono
```

Do not change the 320×240 layout unless you also redraw `firmware/src/main.cpp`. Hex in `theme.ts` and the `C565(...)` macros should describe the same RGB.

## Layout

```
src/app/api/device     ESP32 JSON
src/app/api/snapshot   full bench payload
src/app/api/ingest     usage counter
src/app/api/feeds      add / reset / remove
src/lib/quotas.ts      window math
firmware/src/main.cpp  TFT_eSPI twin
data/store.json        local state (gitignored)
```

Windows don't reset on wall-clock boundaries: each one rolls on its own offset, measured from when it started ticking (`startedAt + span`).

## Live usage

The LCD does not call OpenAI/Claude/etc. A collector on this machine does, then writes numbers into the local store.

1. Copy `.env.example` to `.env.local`.
2. Fill only the keys you have. Missing keys are skipped, not fatal.
3. Restart `npm run dev`.
4. Use **Collectors → Refresh now** on the Bench.

Safety notes:

- Keys are server-only. Do not prefix them with `NEXT_PUBLIC_`.
- The ESP32 still only GETs `/api/device` over HTTP on your LAN.
- Claude is opt-in (`CLAUDE_USAGE=1`) because it reads the local Claude Code login and hits an undocumented usage route.
- Collectors run at most every 3 minutes. Google Workspace Gemini is not collected.
