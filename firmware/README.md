# Firmware

PlatformIO project for the **Sunton ESP32-2432S028** ("Cheap Yellow Display", CYD): ESP32 + ILI9341 320×240 panel. Powered and flashed over the same USB-C cable.

## Prerequisites

- [VS Code](https://code.visualstudio.com/) + the [PlatformIO IDE extension](https://marketplace.visualstudio.com/items?itemName=platformio.platformio-ide), **or** the `pio` CLI (`pip install platformio`).
- Sunton ESP32-2432S028 with resistive touch. First boot takes a few seconds while PlatformIO downloads the toolchain and libs (`TFT_eSPI`, `ArduinoJson`).

## Configure

Copy the template, never commit your copy:

```bash
cp firmware/include/secrets.h.example firmware/include/secrets.h
```

Edit `firmware/include/secrets.h`:

| Define | Value |
| --- | --- |
| `WIFI_SSID` / `WIFI_PASS` | Your access point credentials. 2.4 GHz only — the ESP32 has no 5 GHz radio. |
| `QUOTA_HOST` | LAN IP of the machine running `npm run dev` (the dev server binds `0.0.0.0:43127`). Find it with `ipconfig`/`ip addr`. |
| `QUOTA_PORT` | `43127`, matching the dev server. |
| `QUOTA_PATH` | `/api/device` |

Optional token auth: start the companion server with `QUOTA_TOKEN=<value>` set, then add to `secrets.h`:

```c
#define QUOTA_TOKEN "<same value>"
```

The firmware sends it as `X-Quota-Token` on control requests. Leave it undefined when the server runs without a token.

## Build and flash

From this directory:

```bash
pio run -t upload   # builds and flashes over USB-C
pio device monitor  # serial log, 115200 baud
```

In VS Code these are the PlatformIO toolbar buttons (Upload / Serial Monitor). Exit the monitor with `Ctrl+]`.

## Pin map

As configured via `build_flags` in `platformio.ini` — matches stock CYD wiring, no changes needed:

| Signal | GPIO |
| --- | --- |
| `TFT_MISO` | 12 |
| `TFT_MOSI` | 13 |
| `TFT_SCLK` | 14 |
| `TFT_CS` | 15 |
| `TFT_DC` | 2 |
| `TFT_RST` | -1 (no reset wire) |
| `TFT_BL` | 21 (backlight, driven HIGH) |

SPI runs at 40 MHz. The BOOT button is GPIO 0 (used below).

## Controls

- **BOOT button (GPIO 0)**: cycles which feed the hero gauges show. Sends `PATCH /api/settings` with `{"cycle":true}` to the server so the web preview stays in lockstep, then redraws immediately.
- To leave manual cycling, re-enable auto-focus on the Bench page (bezel) — the display shows `AUTO WORST` instead of `LOCKED`.

Poll interval is server-driven: the firmware reads `i` from `/api/device` each cycle (clamped to 5–10 s).

## Troubleshooting

- **`wifi failed`** on screen: wrong SSID/pass, or the AP is 5 GHz-only. Check the monitor output; the board retries every poll cycle, no reflashing needed.
- **`http failed`**: wrong `QUOTA_HOST` or a firewall blocking port 43127. Verify from another machine: `curl http://<QUOTA_HOST>:43127/api/device`.
- **Upload won't connect** (`Failed to connect to ESP32`): hold BOOT during the connect phase, then release. Try lowering `upload_speed`.
- **Flicker**: eliminated by rendering into an off-screen TFT_eSPI sprite and blitting once per frame. On low heap the sprite allocation can fail — the code falls back to direct draws, which work but may tear slightly. Close other Wi-Fi clients or shorten the payload if you see it.
