# Firmware

PlatformIO project for the **Sunton ESP32-2432S029** USB-C Cheap Yellow Display: ESP32 + inverted ILI9341 320×240. Powered and flashed over the same USB-C cable (CH340).

Classic micro-USB ESP32-2432S028 boards often do **not** need `TFT_INVERSION_ON`. This USB-C panel does.

## Prerequisites

- [PlatformIO](https://platformio.org/) CLI (`pip install platformio`) or the VS Code extension
- 2.4 GHz Wi-Fi (the ESP32 has no 5 GHz radio)

On Windows, set UTF-8 before upload so esptool progress bars do not crash PlatformIO:

```powershell
chcp 65001
$env:PYTHONIOENCODING = "utf-8"
$env:PYTHONUTF8 = "1"
```

## Configure

```bash
cp firmware/include/secrets.h.example firmware/include/secrets.h
```

Never commit `secrets.h`.

| Define | Value |
| --- | --- |
| `WIFI_SSID` / `WIFI_PASS` | 2.4 GHz access point |
| `QUOTA_HOST` | LAN IPv4 of the machine running `npm run dev` (`ipconfig` / `ip addr`) |
| `QUOTA_PORT` | `43127` |
| `QUOTA_PATH` | `/api/device` |

Optional: `#define QUOTA_TOKEN "..."` to match the companion `QUOTA_TOKEN` on `PATCH /api/settings`.

## Build and flash

This CH340 does not auto-enter download mode. **Hold BOOT, tap RST, keep holding BOOT** until esptool prints `Connected`, then release.

From this directory:

```bash
python -m platformio run
# then, with BOOT held:
python -m platformio run -t upload --upload-port COMx
```

If PlatformIO’s stdout thread dies on Unicode progress bars, flash the merged image directly:

```bash
esptool --chip esp32 --port COMx --baud 115200 --before default-reset --after hard-reset write-flash --flash-mode dio --flash-freq 40m --flash-size 4MB 0x0 .pio/build/cyd/firmware.factory.bin
```

Serial: `python -m platformio device monitor --port COMx --baud 115200`.

## Pin map / panel

Matches stock CYD HSPI wiring. `platformio.ini` sets inversion, 27 MHz SPI, and 115200 upload.

| Signal | GPIO |
| --- | --- |
| `TFT_MISO` | 12 |
| `TFT_MOSI` | 13 |
| `TFT_SCLK` | 14 |
| `TFT_CS` | 15 |
| `TFT_DC` | 2 |
| `TFT_RST` | -1 |
| `TFT_BL` | 21 (HIGH) |

ASCII-only labels on the panel. Built-in fonts cannot draw UTF-8 (`·`, etc.).

## Controls

- **BOOT (GPIO 0)** after boot: cycles the hero feed (`PATCH /api/settings` `{"cycle":true}`), then redraws.
- Re-enable auto-focus on the Bench to leave `LOCKED` and return to `AUTO WORST`.

Poll interval comes from `/api/device` `i` (clamped 5–10 s). The full-frame sprite is freed around each HTTP GET so TCP has heap.

## Troubleshooting

- **`wifi failed`**: wrong SSID/pass, or 5 GHz-only AP.
- **`http N`**: Wi-Fi is up; the GET failed. `-1` is connection refused (companion down, stale `QUOTA_HOST`, firewall, or VPN). `-99` is JSON parse. `403`/`401` is token auth. Allow inbound TCP **43127**; Windows “Public” Ethernet and Twingate commonly block LAN clients.
- **Wrong boot mode `0x13`**: not holding BOOT during connect.
- **White / inverted colors**: this firmware already sends `TFT_INVERSION_ON`. Dual-USB ST7789 boards need a different driver.
- **Garbage in the header clock**: fixed by copying `t` out of ArduinoJson before mutating the document. Reflash if you are on an older build.
