#pragma once

// This file is OPTIONAL. The primary way to configure a board is the
// captive portal: flash a blank build, join the USAGE-MONITOR-XXXX Wi-Fi it
// broadcasts, and fill in the form at http://192.168.4.1.
//
// Values here only act as DEFAULTS for that runtime config — handy for
// flashing a fleet with the right server pre-filled. Anything saved through
// the portal is stored in NVS and wins over these on every later boot
// (a 10s BOOT hold factory-resets back to the portal).
//
// To use it: copy this file to secrets.h (gitignored) and edit the copy.

#define WIFI_SSID "your-ssid"    // leave the placeholder to boot straight into the portal
#define WIFI_PASS "your-password"

// LAN IP of the machine running `npm run dev`
#define QUOTA_HOST "192.168.1.50"
#define QUOTA_PORT 43127
#define QUOTA_PATH "/api/device"

// --- Optional: only needed when the server is reachable beyond your LAN ---

// Sent as X-Quota-Token on every poll. Set this to the server's DEVICE_TOKEN
// (or its QUOTA_TOKEN — both pass the read guard). It is never used as the
// over-the-air update password: it travels on every poll.
// #define QUOTA_TOKEN "change-me-long-random-string"

// Password for over-the-air updates (pio run -e cyd-ota), 8-32 characters and
// different from QUOTA_TOKEN. Set this even on a trusted LAN — without it OTA
// stays disabled and every update needs the USB cable. The portal's OTA field
// overrides it.
// #define QUOTA_OTA_PASS "change-me-different-random-string"

// Default the poll to HTTPS instead of plain HTTP (e.g. a VPS behind a
// Caddy/nginx TLS proxy — then QUOTA_PORT is usually 443). The portal's
// TLS checkbox can flip this per device.
// #define QUOTA_TLS 1

// Optionally pin the TLS server's root CA (PEM). Without it the link is
// encrypted but the server's identity is not verified. This one stays
// compile-time only — a multi-kilobyte PEM has no place in a portal form.
// #define QUOTA_TLS_CA \
//   "-----BEGIN CERTIFICATE-----\n" \
//   "...base64 lines of your CA certificate...\n" \
//   "-----END CERTIFICATE-----\n"

// --- Optional: LED + backlight overrides (defaults suit stock CYD boards) ---

// Rear RGB status LED: crit = red, warn = amber, ok = the theme's `glow` colour.
// #define STATUS_LED 0            // disable entirely
// #define LED_R_PIN 4             // stock CYD wiring, active-low
// #define LED_G_PIN 16
// #define LED_B_PIN 17
// #define LED_ACTIVE_LOW 0        // if your LED is wired active-high
// Per-die gains on the linear 12-bit duty (after the gamma table), for LED packages
// whose red, green and blue dies differ in strength. 1.0 = unchanged; values above
// 1.0 clip at full duty. The light sensor never scales the LED.
// #define LED_GAIN_R 1.0f
// #define LED_GAIN_G 0.8f
// #define LED_GAIN_B 1.0f

// Ambient auto-dim from the onboard light sensor (GPIO34 on stock boards).
// #define AUTO_DIM 0              // pin the backlight at full brightness
// #define LDR_PIN 34
// #define LDR_LOW_IS_BRIGHT 0     // if your sensor reads HIGHER in bright rooms
// #define BL_FULL 255             // PWM duty per brightness tier (0-255)
// #define BL_MED 120
// #define BL_LOW 40

// --- Optional: touch (defaults suit stock CYD boards) ---

// Raw readings at the edges with the picture in landscape. Watch
// the serial log ("touch: raw 1820,2210 at 118,160") if taps open the wrong feed.
// #define TOUCH_RAW_LEFT 200
// #define TOUCH_RAW_RIGHT 3700
// #define TOUCH_RAW_TOP 240
// #define TOUCH_RAW_BOTTOM 3800
// #define TOUCH_SWAP_XY 1         // if the axes are exchanged
// #define TOUCH_ZONES 0           // every tap just turns the page
