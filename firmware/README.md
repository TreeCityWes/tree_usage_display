# Firmware

PlatformIO project for the **Sunton ESP32-2432S029** USB-C Cheap Yellow Display: ESP32 + inverted ILI9341 320×240. Powered and flashed over the same USB-C cable (CH340).

Classic micro-USB ESP32-2432S028 boards often do **not** need `TFT_INVERSION_ON`. This USB-C panel does.

## Generated header

`include/segments.h` (dial, bar and seven-segment numeral geometry) is generated from `src/lib/segments.ts` so the phone and the CYD draw the same shapes. After changing `segments.ts`, run `npm run gen:segments` from the project root (Node 22.6 or later). A test fails if the header is stale, and another compiles it as gnu++11 with a host compiler (`zig c++`, `g++` or `clang++`, when one is installed) and checks it against the TypeScript.

## Prerequisites

- [PlatformIO](https://platformio.org/) CLI (`pip install platformio`) or the VS Code extension; install `esptool` too if using the factory-image bundler
- `platformio.ini` pins the ESP32 platform to 6.13.0 (Arduino core 2.0.17). Newer majors change the SPI, LEDC and mbedTLS APIs this firmware uses and do not build
- 2.4 GHz Wi-Fi (the ESP32 has no 5 GHz radio)
- A USB data cable for initial flashing. A powered screen alone does not confirm a USB data connection; the CH340 must appear as a serial port.

On Windows, set UTF-8 before upload so esptool progress bars do not crash PlatformIO:

```powershell
chcp 65001
$env:PYTHONIOENCODING = "utf-8"
$env:PYTHONUTF8 = "1"
```

## First boot: captive-portal onboarding

No `secrets.h` needed. Flash the stock build and the device boots into **setup mode**:

1. The screen shows a Wi-Fi network named **`USAGE-MONITOR-XXXX`** (XXXX comes from the MAC, so two boards never collide) and its **password**, a fresh random 8-character code each time setup mode starts. Join it from a phone or laptop with that password.
2. Most OSes auto-open the setup page ("sign in to network"). If not, browse to **http://192.168.4.1**.
3. Pick your 2.4 GHz network from the scanned list (or type a hidden SSID), enter its password, and set the server **host / port / path** (LAN IP of the machine running `npm run dev`, port `43127`, path `/api/device`). Optionally add a **device token** (sent as `X-Quota-Token`), tick **HTTPS** for a TLS-fronted server, and set an **OTA password** (8–32 characters, different from the token). When you reopen setup later, saved token and OTA fields show as *saved* and are never sent back to the page; leave them blank to keep them, or tick their *Clear* box to remove them.
4. Save — the device stores everything in flash (NVS) and reboots straight onto your network.

The portal only ever runs when the device is un-provisioned: after first flash, after a factory reset, or if joining the saved network fails 3 times in a row (60 s total — the screen then says `wifi join failed` and setup mode reopens, so a bad password or a renamed network never bricks the display). After a failed join the board keeps retrying the saved network in the background every 60 s while nobody is connected to the setup network, so a router reboot or power cut does not strand it in setup mode.

**Security notes**: the setup network uses WPA2 with the password shown on the screen, so only someone who can see the display can join it, and the portal submission (Wi-Fi password, device token) is encrypted over the air. The portal page itself is plain HTTP inside that network. With **HTTPS** ticked but no `QUOTA_TLS_CA` pinned at build time, the link to the server is encrypted but the server's identity is not verified. The saved settings sit in NVS flash unencrypted; anyone with physical access and a USB cable can dump them, so factory-reset (hold BOOT 10 s) before selling or gifting the board.

### Factory reset

**Hold BOOT for 10 seconds.** After 3 s the screen shows a countdown (`RESET IN 7... RELEASE TO CANCEL`); at zero the saved config is wiped and the device reboots into the portal. Short press (next screen) and ~1 s press (auto-rotate) still work as before.

## Web firmware updates (from /config)

Only upload trusted portal-only app builds with the `portal-v1` marker. Older unmarked images, bench builds and builds with embedded settings are USB-only. A marker is a packaging check, not proof of authorship. Verify the published SHA-256 before uploading. The approval includes the reviewed digest, so replacing the staged file requires fresh approval.

Once a board runs a build with the web updater (this one or later) and has an **OTA password**, you can update it from the browser:

1. Build the app image: `npm run firmware:bundle` writes `public/firmware/usage-monitor-app.bin` (or use `firmware/.pio/build/cyd/firmware.bin`). Bump `FW_VERSION` in `src/main.cpp` so you can tell builds apart.
2. Open `/config` → **FIRMWARE UPDATE** → **CHOOSE .BIN FILE**. The server checks the file before it keeps it, and shows each check:
   - fits the 1.9 MB update slot;
   - is an ESP32 image for this chip (the factory image is refused with a pointer to the app image);
   - is complete: segment checksum and the image's own SHA-256 both match;
   - is an application image;
   - carries this project's build marker for this board (`USAGE-MONITOR-FW|cyd-2432s029|…`).
3. Enter the board's **OTA password** and press **SEND TO DEVICE**. The server does not store the password. It keeps only an HMAC of the file's SHA-256 and size keyed with that password, and forgets the password.
4. On its next poll (within ~10 s) the board sees the offer and checks it again:
   - the HMAC must match **its own** OTA password, or it refuses (`err:auth`);
   - the download must be exactly the announced size, and its SHA-256 must match;
   - ESP-IDF verifies the image before it becomes bootable.

   The panel shows a progress bar, then the board restarts into the new build.
5. **Automatic rollback:** a new build has 10 minutes to validate a device payload, render a frame (even with the backlight off during quiet hours) and confirm the partition with the bootloader. If it cannot, the bootloader switches back to the previous build, and the BOARDS list on `/config` shows `rolled back`. That exact file is not offered to that board again; upload a fixed build. The timer pauses while someone is connected to the setup network.

The BOARDS list shows each board's id (`usage-monitor-xxxx`), version, last poll, and the outcome of its last update. A board that refused or failed a download waits 30 minutes before trying that file again. **STOP OFFERING THIS UPDATE** withdraws it; boards that already installed it keep it.

Limits worth knowing:

- Boards running firmware older than the web updater don't report and can't take web updates. Flash this build once over USB or ArduinoOTA.
- Every board that should take one upload needs the same OTA password. A board with a different password reports `err:auth` and keeps its firmware.
- The OTA password travels from your browser to the server when you press SEND. On a plain-HTTP LAN setup, anyone sniffing that request could read it. Use the server over HTTPS or a tailnet if that matters.
- The HMAC proves the admin approved *this file*, not that it is newer. Someone who captured an old armed offer and can impersonate the server could offer that older, legitimate build again.
- ArduinoOTA uploads go through the same rollback check: the new build must reach the server within 10 minutes.

## OTA updates (after provisioning)

Once provisioned, the firmware listens for password-protected ArduinoOTA uploads as **`usage-monitor-xxxx`** — same suffix as the setup AP. The password is the dedicated **OTA password** from the portal (or `QUOTA_OTA_PASS` at build time). Without one, OTA stays **disabled** (never unauthenticated); serial says so at boot. The device token is **not** used as a fallback: it is sent on every poll, so reusing it would let anyone who sees one poll reflash the board.

> **Upgrading from an older build:** earlier firmware accepted the device token as the OTA password. After this update, a board without a separate OTA password has OTA turned off until you set one: factory-reset (hold BOOT 10 s) and fill in the OTA password during setup, or flash once over USB with `QUOTA_OTA_PASS` defined.

The OTA password is separate from the server's web admin password. The web `/config` page cannot view or change it; its FIRMWARE UPDATE panel asks you to type it each time. Save it when provisioning the device. Updating the firmware preserves the saved password; changing compile-time defaults does not override NVS settings.

From the repository root:

```bash
python -m platformio run -d firmware -e cyd-ota -t upload --upload-port <device-ip>
```

Pass the password via `upload_flags = --auth=...` in `platformio.ini` (see the commented lines) or the `PLATFORMIO_UPLOAD_FLAGS=--auth=...` environment variable. The panel draws a progress bar during the flash and reboots itself. Find the device IP in the serial log or your router's client list (mDNS name `usage-monitor-xxxx.local` also works where mDNS resolves).

OTA listens on UDP port 3232. The display connects back to the uploader's TCP port for the transfer, so the uploader's firewall must allow that connection from the display. Port 3232 is an update protocol, not a web page.

**Images and saved settings:** OTA uses `.pio/build/cyd/firmware.bin`, the application image, and preserves the device's Wi-Fi and server settings. `firmware.factory.bin` contains the bootloader, partition table, and app; flashing that merged image can clear NVS. Use it for first-time setup or a deliberate recovery, not a routine settings-preserving update. A USB application-only update requires checking the installed partition layout and active app slot first; do not assume every device boots from `0x10000`.

**Partition note:** `platformio.ini` selects `min_spiffs.csv`, with two approximately 1.9 MB app slots. Older layouts need a USB partition update before OTA works. Back up settings before changing the partition table. Raw flash backups include device credentials and must remain private.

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
| `QUOTA_TOKEN` *(optional)* | Sent as `X-Quota-Token`; set to the server's `DEVICE_TOKEN` when reads are gated. Not used for OTA |
| `QUOTA_OTA_PASS` *(optional)* | Seeds the over-the-air update password (8–32 characters, different from the token) — set it even on a trusted LAN, or OTA stays disabled until one is set in the portal |
| `QUOTA_TLS` *(optional)* | `1` to default the poll to HTTPS (VPS behind Caddy/nginx — see the root README) |
| `QUOTA_TLS_CA` *(optional)* | PEM root CA to pin the server; without it TLS encrypts but doesn't verify identity |
| `STATUS_LED` *(optional)* | Rear RGB status LED, default `1`; set `0` to disable |
| `LED_R_PIN` / `LED_G_PIN` / `LED_B_PIN` *(optional)* | LED pins, default `4`/`16`/`17` (stock CYD); `LED_ACTIVE_LOW` default `1` |
| `TOUCH_ZONES` *(optional)* | What a tap does depends on where it lands, default `1`; `0` makes every tap turn the page |
| `TOUCH_RAW_LEFT` / `_RIGHT` / `_TOP` / `_BOTTOM` *(optional)* | Raw touch readings at the edges with the picture in landscape; defaults `200`/`3700`/`240`/`3800`. Swap a pair if that axis is mirrored |
| `TOUCH_SWAP_XY` *(optional)* | `1` if the panel reports its axes exchanged, default `0` |
| `LED_GAIN_R` / `LED_GAIN_G` / `LED_GAIN_B` *(optional)* | Per-channel brightness correction, each defaults to `1.0f` |
| `AUTO_DIM` *(optional)* | Ambient backlight dimming, default `1`; set `0` for always-full brightness |
| `LDR_PIN` *(optional)* | Light sensor pin, default `34`; `LDR_LOW_IS_BRIGHT` default `1` (stock CYD reads lower when brighter) |
| `BL_FULL` / `BL_MED` / `BL_LOW` *(optional)* | Backlight PWM duty per tier, defaults `255`/`120`/`40` |

On a plain LAN setup, leave the optional defines out — the read-only `GET /api/device` needs no token unless the server sets `DEVICE_TOKEN`.

## Build and flash

This CH340 does not auto-enter download mode. **Hold BOOT, tap RST, keep holding BOOT** until esptool prints `Connected`, then release.

For an initial installation, from the repository root:

```bash
python -m platformio run -d firmware -e cyd
# then, with BOOT held:
python -m platformio run -d firmware -e cyd -t upload --upload-port COMx
```

To generate a merged factory image, run `npm run firmware:bundle` from the repository root. If PlatformIO's upload output fails on Windows, the resulting image can be flashed directly for initial setup:

```bash
esptool --chip esp32 --port COMx --baud 115200 --before no-reset --after hard-reset write-flash --flash-mode dio --flash-freq 40m --flash-size 4MB 0x0 public/firmware/firmware.factory.bin
```

Serial: `python -m platformio device monitor --port COMx --baud 115200`.

## Pin map / panel

Uses the stock CYD display pins remapped onto VSPI, with touch on a separate HSPI peripheral. `platformio.ini` sets inversion, 40 MHz display SPI, and 115200 USB upload.

| Signal | GPIO |
| --- | --- |
| `TFT_MISO` | 12 |
| `TFT_MOSI` | 13 |
| `TFT_SCLK` | 14 |
| `TFT_CS` | 15 |
| `TFT_DC` | 2 |
| `TFT_RST` | -1 |
| `TFT_BL` | 21 (HIGH) |
| Touch clock / MISO / MOSI | 25 / 39 / 32 |
| Touch CS / IRQ | 33 / 36 |

Touch uses the XPT2046 driver, pinned to upstream release v1.4. The stock calibration is accurate enough for the tap zones on most panels and follows the orientation. If taps open the wrong feed, watch the serial log (`touch: raw 1820,2210 at 118,160`) and set `TOUCH_RAW_*`. Hardware references: [CYD pin map](https://github.com/witnessmenow/ESP32-Cheap-Yellow-Display/blob/main/PINS.md) and [XPT2046 driver](https://github.com/PaulStoffregen/XPT2046_Touchscreen/tree/v1.4).

The UI boots portrait 240×320 (`SCREEN_ROT 0` in `main.cpp`; set `2` if your case mounts the panel upside-down). Orientation is otherwise runtime: the server payload's `o` flag (set from `/config` → DISPLAY → ORIENTATION) flips the panel to landscape 320×240 on the next poll — landscape rotates 90° clockwise from whichever portrait rotation `SCREEN_ROT` picks, so flipped cases stay flipped.

ASCII-only labels on the panel. Built-in fonts cannot draw UTF-8 (`·`, etc.).

## Controls

The first page lists every feed; after it comes one page per feed. With a single feed only its page shows.

| Do this | To |
| --- | --- |
| Tap a feed on the first page | Open that feed |
| Tap the top of a feed's page | Go back to the first page |
| Tap anywhere else, or the bottom strip | Go to the next page |
| Tap the bottom strip while it says `LINK LOST` | See what is wrong and what to do |
| Tap that explanation | Try again now. A tap at the top, or BOOT, goes back; it closes by itself after a minute |
| Press BOOT | Go to the next page |
| Hold BOOT for about a second | Turn the pages automatically, every 7 seconds, or stop. The footer says `AUTO` |
| Hold BOOT for 10 seconds | Erase the settings. A countdown starts after 3 seconds; let go to cancel |

A held finger counts once. Turning a page by hand pauses `AUTO` for 30 seconds. In quiet hours the first tap or press only lights the panel. Pages turn without asking the server, but a poll in progress can delay a tap for a moment.

The footer's right side says `NOMINAL`, `N ALERTS` (fresh feeds at or over a mark, not unread notifications), `NO FRESH DATA`, or `LINK LOST` with the time of the last reading.

## Losing the link

The last numbers stay, dimmed, and the footer names the cause:

| Footer | Cause |
| --- | --- |
| `NO WI-FI` | The board is not on the network. It keeps trying to rejoin by itself |
| `NO SERVER` | Nothing answers at the saved address: the server is off, its address changed, or a firewall blocks TCP **43127** (Windows "Public" networks and Twingate often do) |
| `BAD TOKEN` | HTTP 401 or 403. The device token does not match `DEVICE_TOKEN`, the server's host allowlist rejects the name, or a proxy in front asks for a sign-in |
| `NOT FOUND` | HTTP 404. Something answers, but not a usage monitor: check the address and path |
| `ERROR` | Any other HTTP error. The explanation gives its number; see the server's log |
| `BAD REPLY` | The reply stopped halfway, was over 16 KB, or was not JSON |

The board polls every 5 to 10 seconds, as `i` in the payload asks. After 4 failures it waits 15 seconds, after 11 it waits 30, and it asks at once when the Wi-Fi returns. Connecting may take 3 seconds and a reply 10, so a stalled server cannot freeze the screen. A 60-second watchdog restarts a board that hangs anyway; the serial log names the last restart (`boot: reset reason 6` or `7` is the watchdog).

## LED & dimming

- **Status LED** (rear RGB, GPIO 4/16/17, active-low on stock CYDs): follows the worst fresh, metered, non-ghost feed. The palette's own `glow` colour breathes every six seconds while all is well, amber breathes every 2.4 seconds at warning, and red pulses at critical. It blinks twice when a feed crosses a mark. A faint amber blink now and then means the link is lost; dark means quiet hours or no fresh data. At startup it shows red, green and blue in turn. Disable with `#define STATUS_LED 0` in `secrets.h`.
- **Ambient auto-dim**: the onboard light sensor (GPIO 34) steps the backlight through three PWM tiers (full/medium/low) with hysteresis and a running average, sampled every couple of seconds. Stock CYD sensors read *lower* in bright rooms; if yours dims in daylight, set `LDR_LOW_IS_BRIGHT 0`. Every change fades: 0.4 seconds between tiers, 1.5 seconds into quiet hours. Tier changes are logged to serial (`ldr raw=... bright=... tier=...`) to help calibrate. Disable with `#define AUTO_DIM 0`.
- **Quiet hours**: when the server payload carries `dim: 1` (the window is evaluated against the **server's** local clock, not the device's), the backlight and LED switch off and the screen stops repainting. A tap or BOOT press wakes the panel at low brightness for 30 seconds without changing screens. The panel comes back on its own when the server clears the flag.

Optional payload fields, all safe to leave out:

- `st: 1` (stale): the feed's numbers dim and it says `STALE`. Its page adds how old the reading is and where to look: `STALE 45M, see /config`.
- `eta`: `FULL ~3:40PM` on the feed's page, `FULL ~TUE 5PM` on a later day, `FULL ~JAN 12` after six days.
- `login: 1`: the program this feed is read through has to be signed in again on the server. The feed counts as stale, and Drawer Meters says `LOGIN`.
- `rw`: sent on one feed, the first expected to hit a limit. Drawer Meters shows it as Runway: `k` is the limit, `m` the minutes left, `0` for full now.
- `ck`: how to print the clock. `12` is 12-hour, `12s` is 12-hour without seconds and `24s` is 24-hour without seconds; left out, it is 24-hour with seconds. `t` is always `HH:MM:SS`.
- `fc`: the display face. A face this firmware does not have draws the classic page.
- `o: 1`: landscape. `demo: 1`: the footer says `DEMO`.

## Troubleshooting

- **`wifi join failed` + setup mode**: wrong SSID/pass, or 5 GHz-only AP. The portal reopens with your previous server settings pre-filled — just re-enter the Wi-Fi details.
- **Setup mode after a factory-image flash**: the merged image may have cleared saved settings. Provision Wi-Fi and the server address again. Use OTA for later updates that preserve settings.
- **Web update says `refused: OTA password does not match`**: the password typed into `/config` differs from the one saved in that board's setup portal. Press STOP OFFERING, upload again, and send with the right password.
- **Web update shows `rolled back`**: the new build booted but never got a good frame from the server within 10 minutes (Wi-Fi settings, server address, or a bug in the build). The board is back on its previous firmware. Fix the build and upload it; the same file is not retried.
- **No boards listed under FIRMWARE UPDATE**: the board runs firmware older than the web updater. Flash once over USB (`npm run flash`) or ArduinoOTA.
- **OTA upload refused (auth failed)**: the `--auth` password must match the OTA password set in the portal (or `QUOTA_OTA_PASS`). The device token no longer works for OTA.
- **`LINK LOST`**: see [Losing the link](#losing-the-link).
- **Wrong boot mode `0x13`**: not holding BOOT during connect.
- **White / inverted colors**: this firmware already sends `TFT_INVERSION_ON`. Dual-USB ST7789 boards need a different driver.
- **Garbage in the header clock**: fixed by copying `t` out of ArduinoJson before mutating the document. Reflash if you are on an older build.

## Clock updates

The clock advances locally once per second between the 5-10 second
usage polls, resynchronizing from the server's time string on every successful
response. Only the header clock strip is repainted. Midnight and the 32-bit
millis rollover are handled without a new time server or extra API requests.
A blocking HTTP request can briefly delay painting; elapsed time catches up
when it finishes. The browser preview uses the same elapsed-time behavior.

## Validation

From the repository root, run `npm run lint`, `npm run typecheck`, and `npm test`. On a fresh checkout, run `npx next typegen` before typechecking. Compile the firmware with `python -m platformio run -d firmware -e cyd`. Version 0.7.0 with all eight faces takes 62% of the 1.9 MB app slot and 21% of the RAM.

The logic in `include/*.h` has host tests that need no board. CI runs them all, like this:

```bash
for t in firmware/tests/*_test.cpp; do
  g++ -std=c++11 -Wall -Wextra -Werror -Ifirmware/include "$t" -o /tmp/cyd-test -lm && /tmp/cyd-test || break
done
```

`cyd_roster_test`, `cyd_touch_test` and `cyd_link_test` also print tables into `tests/golden/`, and vitest checks the web preview against the same files. After a deliberate change, run the test with `--write` and change `src/lib/cyd-screen.ts` or `src/lib/roster-layout.ts` to match.

## Hardware release checks

Use a spare board with a known working previous slot and a USB recovery image. Record board revision, app digest, server build and result for each step.

1. Provision over the portal. Verify portrait and landscape, touch navigation, page changes, partial redraws and the fallback face.
2. Interrupt Wi-Fi and restore it. Confirm stale and recovered screens, then check quiet hours with the backlight off.
3. Approve a clean app image. Verify that a changed upload requires review, a wrong OTA password fails, and the board confirms only after rendering a valid frame.
4. On a test listener return malformed JSON, then a valid JSON error object. Leave the board without a usable frame for the verification interval. Check the previous build returns and reports rollback.
5. Repeat a successful upgrade during quiet hours. Check the panel stays dark, wakes on schedule and reports the expected digest after reboot.

Never use a production board for deliberate failure tests.
