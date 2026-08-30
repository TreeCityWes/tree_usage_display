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

## First boot: captive-portal onboarding

No `secrets.h` needed. Flash the stock build and the device boots into **setup mode**:

1. The screen shows a Wi-Fi network named **`USAGE-MONITOR-XXXX`** (XXXX comes from the MAC, so two boards never collide). Join it from a phone or laptop.
2. Most OSes auto-open the setup page ("sign in to network"). If not, browse to **http://192.168.4.1**.
3. Pick your 2.4 GHz network from the scanned list (or type a hidden SSID), enter its password, and set the server **host / port / path** (LAN IP of the machine running `npm run dev`, port `43127`, path `/api/device`). Optionally add a **device token** (sent as `X-Quota-Token`), tick **HTTPS** for a TLS-fronted server, and set an **OTA password**.
4. Save — the device stores everything in flash (NVS) and reboots straight onto your network.

The portal only ever runs when the device is un-provisioned: after first flash, after a factory reset, or if joining the saved network fails 3 times in a row (60 s total — the screen then says `wifi join failed` and setup mode reopens, so a bad password or a renamed network never bricks the display).

**Security notes**: the setup AP is open, so the one-time portal submission (Wi-Fi password, device token) travels unencrypted over the air — run setup somewhere you trust, not in a café. The saved settings sit in NVS flash unencrypted; anyone with physical access and a USB cable can dump them, so factory-reset (hold BOOT 10 s) before selling or gifting the board.

### Factory reset

**Hold BOOT for 10 seconds.** After 3 s the screen shows a countdown (`RESET IN 7... RELEASE TO CANCEL`); at zero the saved config is wiped and the device reboots into the portal. Short press (next screen) and ~1 s press (auto-rotate) still work as before.

## OTA updates (after provisioning)

Once provisioned, the firmware listens for password-protected ArduinoOTA uploads as **`usage-monitor-xxxx`** — same suffix as the setup AP. The password is the **device token**, or the dedicated **OTA password** from the portal if you set one. With neither configured, OTA stays **disabled** (never unauthenticated); serial says so at boot.

```bash
python -m platformio run -e cyd-ota -t upload --upload-port <device-ip>
```

Pass the password via `upload_flags = --auth=...` in `platformio.ini` (see the commented lines) or the `PLATFORMIO_UPLOAD_FLAGS=--auth=...` environment variable. The panel draws a progress bar during the flash and reboots itself. Find the device IP in the serial log or your router's client list (mDNS name `usage-monitor-xxxx.local` also works where mDNS resolves).

**Partition note:** `platformio.ini` sets `board_build.partitions = min_spiffs.csv` — two ~1.9 MB app slots so the ESP32 can hold the running firmware and the incoming one. Boards flashed before this change need **one last USB flash** to pick up the new partition table; OTA works from then on. The current image is ~1.27 MB (64.5 % of a slot).

## Configure (optional)

The portal is the primary configuration path. `secrets.h` is only for pre-seeding defaults at compile time (useful when flashing several boards for the same server) and for the hardware overrides below. Portal-saved values always win over `secrets.h`.

```bash
cp firmware/include/secrets.example.h firmware/include/secrets.h
```

Never commit `secrets.h`.

| Define | Value |
| --- | --- |
| `WIFI_SSID` / `WIFI_PASS` | 2.4 GHz access point (leave the `your-ssid` placeholder to boot into the portal) |
| `QUOTA_HOST` | LAN IPv4 of the machine running `npm run dev` (`ipconfig` / `ip addr`) |
| `QUOTA_PORT` | `43127` (or your TLS proxy's port, usually `443`, with `QUOTA_TLS`) |
| `QUOTA_PATH` | `/api/device` |
| `QUOTA_TOKEN` *(optional)* | Sent as `X-Quota-Token`; set to the server's `DEVICE_TOKEN` when reads are gated. Doubles as the OTA password |
| `QUOTA_OTA_PASS` *(optional)* | Seeds the over-the-air update password — set it even on a trusted LAN, or OTA stays disabled without `QUOTA_TOKEN`/a portal-set password |
| `QUOTA_TLS` *(optional)* | `1` to default the poll to HTTPS (VPS behind Caddy/nginx — see the root README) |
| `QUOTA_TLS_CA` *(optional)* | PEM root CA to pin the server; without it TLS encrypts but doesn't verify identity |
| `STATUS_LED` *(optional)* | Rear RGB status LED, default `1`; set `0` to disable |
| `LED_R_PIN` / `LED_G_PIN` / `LED_B_PIN` *(optional)* | LED pins, default `4`/`16`/`17` (stock CYD); `LED_ACTIVE_LOW` default `1` |
| `LED_WARN_GREEN_DUTY` *(optional)* | Green PWM mixed into red for the warn amber, default `40`; raise if amber looks red, lower if it looks green |
| `AUTO_DIM` *(optional)* | Ambient backlight dimming, default `1`; set `0` for always-full brightness |
| `LDR_PIN` *(optional)* | Light sensor pin, default `34`; `LDR_LOW_IS_BRIGHT` default `1` (stock CYD reads lower when brighter) |
| `BL_FULL` / `BL_MED` / `BL_LOW` *(optional)* | Backlight PWM duty per tier, defaults `255`/`120`/`40` |

On a plain LAN setup, leave the optional defines out — the read-only `GET /api/device` needs no token unless the server sets `DEVICE_TOKEN`.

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

The UI boots portrait 240×320 (`SCREEN_ROT 0` in `main.cpp`; set `2` if your case mounts the panel upside-down). Orientation is otherwise runtime: the server payload's `o` flag (set from `/config` → DISPLAY → ORIENTATION) flips the panel to landscape 320×240 on the next poll — landscape rotates 90° clockwise from whichever portrait rotation `SCREEN_ROT` picks, so flipped cases stay flipped.

ASCII-only labels on the panel. Built-in fonts cannot draw UTF-8 (`·`, etc.).

## Controls

- **BOOT (GPIO 0)** short press: cycles screens locally — the **SUBSCRIPTION** roster page, the **API** roster page, then one detail screen per feed. No server round-trip. When only one page has feeds, the split collapses to a single roster; against a server that predates paging (`pg` absent) it renders the old single **VIEW ALL** page. Footer pips: blue = roster pages, green = feed details.
- **BOOT long press (~1 s)**: toggles auto-rotate. The footer shows `MANUAL` or `AUTO`; in AUTO the screens advance on their own every few polls.
- **BOOT held 10 s**: factory reset — countdown from 3 s in, release to cancel. Wipes the saved config and reboots into the setup portal.

Poll interval comes from `/api/device` `i` (clamped 5–10 s). The full-frame sprite is freed around each HTTP GET so TCP has heap.

## LED & dimming

- **Status LED** (rear RGB, GPIO 4/16/17, active-low on stock CYDs): mirrors the worst non-ghost feed — **red** when any feed is critical, **amber** on warning, **blue** when everything is nominal and the server is reachable. The LED goes dark for the duration of each poll, so a steady color with a blink every few seconds means live and healthy; solid dark means the link is down (or quiet hours). Disable with `#define STATUS_LED 0` in `secrets.h`.
- **Ambient auto-dim**: the onboard light sensor (GPIO 34) steps the backlight through three PWM tiers (full/medium/low) with hysteresis and a running average, sampled every couple of seconds. Stock CYD sensors read *lower* in bright rooms; if yours dims in daylight, set `LDR_LOW_IS_BRIGHT 0`. Tier changes are logged to serial (`ldr raw=... bright=... tier=...`) to help calibrate. Disable with `#define AUTO_DIM 0`.
- **Quiet hours**: when the server payload carries `dim: 1` (the window is evaluated against the **server's** local clock, not the device's), the backlight and LED switch off and the screen stops repainting. Any BOOT press wakes the panel at low brightness for 30 seconds (the wake press does not change screens). The panel comes back on its own when the server clears the flag.

Stale feeds (`st: 1` — a collector has been failing) render dim with a `!` after the name on the roster; a server-projected `eta` ("FULL ~3:40PM") shows on the feed's detail screen; server demo mode replaces `MANUAL`/`AUTO` in the footer with `DEMO`. Paging (`pg: "S"/"A"` per feed) and orientation (`o: 1` = landscape) are also optional payload fields — the firmware works unchanged against older servers (single VIEW ALL page, portrait). Response bodies over 16 KB are skipped as a heap guard.

## Troubleshooting

- **`wifi join failed` + setup mode**: wrong SSID/pass, or 5 GHz-only AP. The portal reopens with your previous server settings pre-filled — just re-enter the Wi-Fi details.
- **Stuck in setup mode after flashing over an old build**: the partition table changed for OTA; do one USB flash of the **merged/factory image** (the esptool command in *Build and flash*) so NVS starts clean.
- **OTA upload refused (auth failed)**: the `--auth` password must match the device token, or the OTA password if one was set in the portal.
- **`http N`**: Wi-Fi is up; the GET failed. `-1` is connection refused (companion down, stale `QUOTA_HOST`, firewall, or VPN). `-99` is JSON parse. `401` from the companion itself means the server sets `DEVICE_TOKEN` and the device's token doesn't match — re-enter it in the portal. `403` (or a `401` with `DEVICE_TOKEN` unset) points at something in front of the server: a reverse proxy or VPN gateway demanding auth, or the companion's host allowlist rejecting the name. Allow inbound TCP **43127**; Windows “Public” Ethernet and Twingate commonly block LAN clients.
- **Wrong boot mode `0x13`**: not holding BOOT during connect.
- **White / inverted colors**: this firmware already sends `TFT_INVERSION_ON`. Dual-USB ST7789 boards need a different driver.
- **Garbage in the header clock**: fixed by copying `t` out of ArduinoJson before mutating the document. Reflash if you are on an older build.
