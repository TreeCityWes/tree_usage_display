#include <Arduino.h>
#include <esp_timer.h>
#include "display_clock.h"
#include "touch_navigation.h"
#include "cyd_layout.h"  // §3 layout arithmetic (and segments.h), host-tested
#include <XPT2046_Touchscreen.h>
#include <math.h>
#include <WiFi.h>
#include <esp_arduino_version.h>
#if ESP_ARDUINO_VERSION_MAJOR >= 3
#include <NetworkClient.h>
#include <NetworkClientSecure.h>
#else
#include <WiFiClient.h>
#include <WiFiClientSecure.h>
using NetworkClient = WiFiClient;
using NetworkClientSecure = WiFiClientSecure;
#endif
#include <HTTPClient.h>
#include <ArduinoJson.h>
// FS.h must land before TFT_eSPI (which sets FS_NO_GLOBALS) so WebServer.h
// still sees the global `FS` alias.
#include <FS.h>
#include <TFT_eSPI.h>
#include <Preferences.h>
#include <WebServer.h>
#include <DNSServer.h>
#include <ArduinoOTA.h>
#include <Update.h>
#include <esp_ota_ops.h>
#include <mbedtls/md.h>

// Firmware identity for the web updater (/config -> FIRMWARE UPDATE). Bump
// FW_VERSION when you ship a build; the board and version label show there.
#ifndef FW_VERSION
#define FW_VERSION "0.4.0"
#endif
#define FW_BOARD "cyd-2432s029"
// The server refuses any upload without this marker (or for another board),
// so a random .bin can never be offered to the display. Printed at boot so
// the linker keeps it.
__attribute__((used)) const char FW_MARKER[] =
    "USAGE-MONITOR-FW|" FW_BOARD "|" FW_VERSION "|" __DATE__ " " __TIME__;

#if __has_include("secrets.h")
#include "secrets.h"
#endif

// secrets.h is optional now: its values only seed the NVS-backed runtime
// config as defaults. The captive portal (first boot, failed join, or a 10s
// BOOT hold) writes NVS, and NVS wins over these on every later boot.
#ifndef WIFI_SSID
#define WIFI_SSID ""
#endif
#ifndef WIFI_PASS
#define WIFI_PASS ""
#endif
#ifndef QUOTA_HOST
#define QUOTA_HOST ""
#endif
#ifndef QUOTA_PORT
#define QUOTA_PORT 43127
#endif
#ifndef QUOTA_PATH
#define QUOTA_PATH "/api/device"
#endif
#ifndef QUOTA_TOKEN
#define QUOTA_TOKEN ""
#endif
// Seeds the ArduinoOTA password for boards provisioned via secrets.h (no
// portal visit). Without it — and without QUOTA_TOKEN — OTA stays disabled.
#ifndef QUOTA_OTA_PASS
#define QUOTA_OTA_PASS ""
#endif

// QUOTA_TLS seeds the HTTPS default (the portal checkbox can flip it later).
// TLS support is always compiled in now that the choice is runtime.
#if defined(QUOTA_TLS) && (QUOTA_TLS + 0)
#define TLS_DEFAULT true
#else
#define TLS_DEFAULT false
#endif

// ---- Optional hardware features — override any of these in secrets.h ----
// Rear RGB status LED (worst feed level: crit=red, warn=amber, ok=off).
#ifndef STATUS_LED
#define STATUS_LED 1
#endif
// Stock CYD wiring (ESP32-2432S028/S029): common-anode LED, ACTIVE LOW.
#ifndef LED_R_PIN
#define LED_R_PIN 4
#endif
#ifndef LED_G_PIN
#define LED_G_PIN 16
#endif
#ifndef LED_B_PIN
#define LED_B_PIN 17
#endif
#ifndef LED_ACTIVE_LOW
#define LED_ACTIVE_LOW 1
#endif

// Ambient backlight dimming from the onboard light sensor.
#ifndef AUTO_DIM
#define AUTO_DIM 1
#endif
// Stock CYD light sensor: GPIO34 (input-only ADC). On these boards the
// reading DROPS as the room gets brighter; set LDR_LOW_IS_BRIGHT 0 if your
// variant reads the other way (watch the serial log to calibrate).
#ifndef LDR_PIN
#define LDR_PIN 34
#endif
#ifndef LDR_LOW_IS_BRIGHT
#define LDR_LOW_IS_BRIGHT 1
#endif
// Backlight PWM duty per tier (0-255).
#ifndef BL_FULL
#define BL_FULL 255
#endif
#ifndef BL_MED
#define BL_MED 120
#endif
#ifndef BL_LOW
#define BL_LOW 40
#endif

// Treecity skin for the USB-C ESP32-2432S029 in a vertical stand (portrait 240x320).
// Cool blues + terminal green — the g_theme defaults below must stay in lockstep
// with the `phosphor` preset in src/lib/theme.ts.

// Portrait. Use 2 instead of 0 if your case mounts the panel the other way up.
#ifndef SCREEN_ROT
#define SCREEN_ROT 0
#endif

// Touch uses its own SPI peripheral; TFT_eSPI retains the default VSPI bus.
// Stock CYD XPT2046 wiring, independent of display rotation (tap anywhere).
SPIClass touchSpi(HSPI);
XPT2046_Touchscreen touchPanel(33);
TouchPress touchPress;
uint32_t lastTouchMs = 0;
constexpr uint8_t TOUCH_IRQ_PIN = 36;

#define C565(r, g, b) (((r & 0xF8) << 8) | ((g & 0xFC) << 3) | (b >> 3))

// Runtime palette, one C565 slot per role. The server can repaint every screen
// remotely by sending `th` ("RRGGBB RRGGBB ..." in role order) in /api/device —
// no reflash, and the frame-signature diff triggers the repaint automatically.
// Defaults are the Treecity phosphor skin; keep them in lockstep with the
// `phosphor` preset in src/lib/theme.ts.
// Roles: 0 BG, 1 PANEL, 2 LINE, 3 DIM, 4 TEXT, 5 GLOW, 6 ACCENT, 7 WARN, 8 CRIT.
uint16_t g_theme[9] = {
  C565(4, 10, 18),     // BG    #040a12
  C565(10, 26, 40),    // PANEL #0a1a28
  C565(18, 52, 76),    // LINE  #12344c
  C565(95, 138, 168),  // DIM   #5f8aa8
  C565(188, 226, 255), // TEXT  #bce2ff
  C565(54, 255, 154),  // GLOW  #36ff9a
  C565(64, 180, 255),  // ACCENT#40b4ff
  C565(255, 179, 71),  // WARN  #ffb347
  C565(255, 77, 94),   // CRIT  #ff4d5e
};
#define COL_BG g_theme[0]
#define COL_PANEL g_theme[1]
#define COL_LINE g_theme[2]
#define COL_DIM g_theme[3]
#define COL_TEXT g_theme[4]
#define COL_GREEN g_theme[5]
#define COL_BLUE g_theme[6]
#define COL_WARN g_theme[7]
#define COL_CRIT g_theme[8]

#define SCR_W 240
#define SCR_H 320

// The server payload's response body must stay far under this — a huge (or
// malicious) body would need three live copies on ~300KB of heap and reboot-loop
// the board. Frames larger than this are skipped, not read.
#define MAX_PAYLOAD_BYTES 16384

// PlatformIO's espressif32 package ships Arduino core 2; core 3 uses pin-based
// PWM instead of explicit channels. Keep backlight/RGB behavior identical.
uint8_t pwmChannel(uint8_t pin) {
  return pin == TFT_BL ? 0 : pin == LED_R_PIN ? 1 : pin == LED_G_PIN ? 2 : 3;
}

void attachPwm(uint8_t pin) {
#if ESP_ARDUINO_VERSION_MAJOR >= 3
  ledcAttach(pin, 5000, 8);
#else
  uint8_t channel = pwmChannel(pin);
  ledcSetup(channel, 5000, 8);
  ledcAttachPin(pin, channel);
#endif
}

void writePwm(uint8_t pin, uint32_t duty) {
#if ESP_ARDUINO_VERSION_MAJOR >= 3
  ledcWrite(pin, duty);
#else
  ledcWrite(pwmChannel(pin), duty);
#endif
}

// Keep in lockstep with DEVICE_FEEDS_MAX in src/lib/display.ts.
#define MAX_FEEDS 8
#define CYCLE_MS 7000   // auto-rotate cadence
#define MANUAL_HOLD_MS 30000
#define LONG_PRESS_MS 900
#define RESET_WARN_MS 3000   // BOOT held this long: factory-reset countdown appears
#define RESET_HOLD_MS 10000  // ...and this long: NVS wiped, reboot into the portal
#define PORTAL_RETRY_MS 60000  // after a failed join, retry the saved Wi-Fi this often...
#define PORTAL_TRY_MS 15000    // ...giving each attempt this long to connect

struct WinData {
  char k[4];      // "H", "5H", "W", "M", "BAL", ...
  long used;
  long limit;
  int pct;
  uint8_t lv;     // 0 ok, 1 warn, 2 crit
  long resetMin;  // minutes until the window resets; -1 = none sent
  char disp[8];   // dollar text ("$9.60" left for BAL, "$2.10" spent); empty = draw pct
};

struct FeedData {
  char id[32];      // stable feed id (`id`), so the selected detail page follows its feed across polls
  long checkedAge;  // minutes since successful collection; -1 = unknown
  char name[20];
  char unit[10];
  int worst;
  uint8_t lv;
  uint8_t ghost;  // tracked but not comparable; render dim
  uint8_t stale;  // collector has been failing; numbers are old — render dim
  int16_t wa;     // warn threshold tick, percent
  int16_t ca;     // crit threshold tick, percent
  uint8_t nWins;  // 0..3 — only the windows the provider actually meters; 0 = no reading yet
  char worstDisp[10];  // dollar text for the WORST column; empty = draw worst%
  char eta[18];   // soonest-full projection ("FULL ~3:40PM"); empty = none
  WinData w[3];
};

TFT_eSPI tft;
TFT_eSprite spr = TFT_eSprite(&tft);
bool sprOk = false;

// Runtime panel size — the server's `o` flag (0 portrait, 1 landscape) swaps
// these at the next poll; boot/portal screens run on the portrait defaults.
int scrW = SCR_W;
int scrH = SCR_H;
bool landscape = false;

FeedData feeds[MAX_FEEDS];
int feedCount = 0;
// One roster page holds every feed (spec §3); the server's sort keeps the subscription tier first.
int pageCount = 1;
int alerts = 0;
char clockStr[12] = "--:--:--";
DisplayClock displayClock;
uint64_t clockTickMs = 0;
// Display title, pushed by the server (`hdr` in the device payload) so users
// can rebrand from the config page without reflashing.
char hdrTitle[16] = "USAGE MONITOR";
bool linkUp = false;
char linkDownMsg[24] = "connecting";  // last LINK DOWN reason, for honest repaints
char lastGoodHhmm[6] = "--:--";       // server clock of the last good poll, for the footer's LINK LOST hh:mm
bool haveGood = false;        // a good payload has been parsed: link loss re-renders it muted, not cold start
bool linkFrameShown = false;  // the panel shows a link-lost frame (muted or cold start) for the current outage

uint32_t pollMs = 8000;
uint32_t lastPoll = 0;
int lastHttp = 0;
String lastFrameSig;
char lastClock[12] = "";
// Server clock (§4 phase and demo clock): server epoch ms = esp_timer ms + srvBaseMs. 0 until the first
// payload that carries `e`. See noteServerClock().
int64_t srvBaseMs = 0;
// The last five clock bases; the largest wins (each is low by its poll's return trip), so one slow
// handshake does not move the clock. Cleared on relink.
ServerClockWindow clockWindow;
// Showreel origin epoch ms (`do`), or 0 when the showreel is not playing (`do` is never 0 on the wire).
int64_t demoOriginMs = 0;

int screen = 0;  // 0 = the roster (pageCount is 1), then one detail per feed
bool autoCycle = false;  // BOOT flips screens; long-press enables auto-rotate
uint32_t lastCycleMs = 0;
uint32_t manualHoldUntil = 0;

int8_t lastBoot = HIGH;
uint32_t bootDownMs = 0;
bool longFired = false;

// Server-pushed flags (part of the frame signature, so flips force a repaint).
bool quietHours = false;  // payload dim=1: backlight off, repaints paused
bool demoMode = false;    // payload demo=1: server is feeding sample data
bool wakeActive = false;  // BOOT or a tap during quiet hours lights the panel for CYD_WAKE_MS
uint32_t wakeStartMs = 0;

uint8_t blTier = 2;   // ambient brightness tier: 0 low, 1 med, 2 full
int ldrAvg = -1;      // running-average light-sensor reading
uint32_t lastLdrMs = 0;
bool wasAsleep = false;

// ---- Runtime config (NVS via Preferences; secrets.h only seeds defaults) ---
Preferences prefs;
char cfgSsid[33] = "";
char cfgPass[65] = "";
char cfgHost[65] = "";
char cfgPath[65] = "/api/device";
char cfgToken[65] = "";
char cfgOtaPass[33] = "";
uint16_t cfgPort = 43127;
bool cfgTls = false;
bool forcePortal = false;  // set by factory reset; cleared by a portal save

char apName[24] = "USAGE-MONITOR";   // SoftAP SSID, MAC-suffixed in setup()
char otaHost[24] = "usage-monitor";  // ArduinoOTA / mDNS hostname

// ---- Captive portal + OTA state --------------------------------------------
bool portalMode = false;
char portalNote[32] = "";  // extra line on the setup screen ("wifi join failed")
char apPass[9] = "";       // per-session WPA2 password for the setup network, shown on the LCD
// A join failure (router slower than the board after a power cut, a brief
// outage) must not strand the board in setup mode: while nobody is using the
// portal, keep retrying the saved network in the background.
bool portalRetry = false;
uint32_t portalRetryAt = 0;
uint32_t portalTryStart = 0;
bool portalTrying = false;
WebServer portalServer(80);
DNSServer portalDns;
String scanOptions;        // cached <option> list from the last Wi-Fi scan
uint32_t lastScanMs = 0;
bool otaReady = false;
bool otaActive = false;    // an OTA transfer owns the panel and the loop

// Factory-reset hold tracking (main mode). The portal branch keeps its own.
bool resetCountdown = false;
int resetSecsShown = -1;
bool longWasToggle = false;  // the 900ms action was the auto-rotate toggle

// Web updater state. See runWebUpdate().
#define FW_VERIFY_MS 600000UL       // a new build must reach the server within 10 min
#define FW_RETRY_MS (30UL * 60000)  // after a failed download, wait before retrying that image
struct FwOffer {
  bool pending;
  char sha[65];     // SHA-256 of the whole .bin file
  char digest[65];  // the image's own appended SHA-256 (what we report when running it)
  char tag[65];     // HMAC-SHA256(otaPassword, "usage-monitor-fw|<sha>|<size>")
  char ver[33];
  uint32_t size;
};
FwOffer fwOffer = {};
char fwDigest[65] = "";      // running image's digest, hex
char fwResult[49] = "";      // outcome to report on the next poll (X-Fw-Result)
char fwFailedSha[65] = "";   // last image that failed to download/verify...
uint32_t fwFailedAt = 0;     // ...and when
char fwBadSha[65] = "";      // an image that booted and rolled back: never retried
bool fwPendingVerify = false;  // running a fresh update that has not proven itself yet

// Arduino core hook: keep a freshly flashed build in PENDING_VERIFY so the
// bootloader can roll it back if it never reaches the server.
extern "C" bool verifyRollbackLater() { return true; }

void dropSprite() {
  if (!sprOk) return;
  spr.deleteSprite();
  sprOk = false;
}

void makeSprite() {
  if (sprOk) return;
  spr.setColorDepth(16);
  spr.createSprite(scrW, scrH);
  sprOk = spr.getPointer() != nullptr;
}

// Server-pushed orientation. Landscape rotates 90° clockwise from whichever
// portrait rotation the case dictates, so upside-down mounts stay upside down.
void applyOrientation(bool land) {
  if (land == landscape) return;
  landscape = land;
  dropSprite();
  tft.setRotation(land ? (SCREEN_ROT == 2 ? 3 : 1) : SCREEN_ROT);
  scrW = land ? SCR_H : SCR_W;
  scrH = land ? SCR_W : SCR_H;
  tft.fillScreen(COL_BG);
  lastClock[0] = 0;
}

uint16_t levelColor(uint8_t lv) {
  if (lv >= 2) return COL_CRIT;
  if (lv == 1) return COL_WARN;
  return COL_GREEN;
}

uint8_t parseLevel(const char *lv) {
  if (lv && strcmp(lv, "crit") == 0) return 2;
  if (lv && strcmp(lv, "warn") == 0) return 1;
  return 0;
}

// One hex role ("RRGGBB") → C565. Returns false on any malformed input, so a
// partial/garbled `th` leaves the previous palette untouched.
bool parseHexRole(const char *s, uint16_t &out) {
  if (!s || strlen(s) != 6) return false;
  long v = 0;
  for (int i = 0; i < 6; i++) {
    char c = s[i];
    int d;
    if (c >= '0' && c <= '9') d = c - '0';
    else if (c >= 'a' && c <= 'f') d = c - 'a' + 10;
    else if (c >= 'A' && c <= 'F') d = c - 'A' + 10;
    else return false;
    v = (v << 4) | d;
  }
  out = C565((v >> 16) & 0xFF, (v >> 8) & 0xFF, v & 0xFF);
  return true;
}

// Applies the payload's `th` theme ("RRGGBB RRGGBB ..." in role order). Any
// missing/malformed role keeps its current value, so a truncated string paints
// partially rather than corrupting the palette.
void applyThemeWire(const char *th) {
  if (!th || !*th) return;
  char buf[9 * 7];
  strncpy(buf, th, sizeof(buf) - 1);
  buf[sizeof(buf) - 1] = 0;
  int idx = 0;
  char *save = nullptr;
  for (char *tok = strtok_r(buf, " ,", &save); tok && idx < 9; tok = strtok_r(nullptr, " ,", &save)) {
    uint16_t color;
    if (parseHexRole(tok, color)) g_theme[idx] = color;
    idx++;
  }
}

// ---- Status LED + backlight ------------------------------------------------

// Quiet hours (server dim=1) keep the panel dark until a BOOT press or a tap buys 30 s. The loop clears
// wakeActive when the 30 s are up or quiet hours end (cydWakeOver), so no stale deadline survives a wrap.
bool displayAsleep() {
  return quietHours && !wakeActive;
}

#if STATUS_LED
// The green die on these RGB packages is far brighter than the red one, so an
// equal red+green "amber" reads as plain green. PWM lets red dominate the mix.
#ifndef LED_WARN_GREEN_DUTY
#define LED_WARN_GREEN_DUTY 40
#endif

void ledDuty(uint8_t pin, uint8_t level) {
  writePwm(pin, LED_ACTIVE_LOW ? (uint32_t)(255 - level) : (uint32_t)level);
}
#endif

// Worst non-ghost feed level → rear RGB LED: crit=red, warn=amber,
// ok=blue (the "connected and nominal" resting state). Dark while the link is
// down (stale colors would lie) and during quiet hours.
void applyStatusLed() {
#if STATUS_LED
  uint8_t lv = 0;
  if (linkUp && !quietHours) {
    for (int i = 0; i < feedCount; i++) {
      if (!feeds[i].ghost && feeds[i].lv > lv) lv = feeds[i].lv;
    }
  }
  uint8_t r = 0, g = 0, b = 0;
  if (lv == 2) {
    r = 255;                                  // crit: red
  } else if (lv == 1) {
    r = 255;                                  // warn: red-dominant amber
    g = LED_WARN_GREEN_DUTY;
  } else if (linkUp && !quietHours) {
    b = 255;                                  // nominal + connected: blue
  }
  ledDuty(LED_R_PIN, r);
  ledDuty(LED_G_PIN, g);
  ledDuty(LED_B_PIN, b);
#endif
}

// Start with the status LED dark; regular polls keep its current color steady.
void clearStatusLed() {
#if STATUS_LED
  ledDuty(LED_R_PIN, 0);
  ledDuty(LED_G_PIN, 0);
  ledDuty(LED_B_PIN, 0);
#endif
}

// Backlight (§3): applyBacklight() sets the target duty, and backlightTick() (every loop pass) walks the
// PWM there in a straight line: 1.5 s down to dark on entering quiet hours (or when a wake ends), 400 ms
// for every other change. No tween engine; a blocking poll can stall a ramp, which then jumps to catch up.
CydRamp blRamp = {0, 0, 0, 0};
int16_t blWritten = -1;  // the duty last written to the pin, -1 = none yet

uint8_t tierDuty() {
#if AUTO_DIM
  return blTier >= 2 ? BL_FULL : (blTier == 1 ? BL_MED : BL_LOW);
#else
  return BL_FULL;
#endif
}

void backlightTick() {
  const uint32_t now = millis();
  const uint8_t duty = cydRampAt(blRamp, now);
  cydRampSettle(blRamp, now);
  if (duty == blWritten) return;
  blWritten = duty;
#if TFT_BACKLIGHT_ON == LOW
  writePwm(TFT_BL, 255 - duty);  // boards that sink the backlight invert the duty
#else
  writePwm(TFT_BL, duty);
#endif
}

// Quiet hours win: dark, or BL_LOW during a BOOT wake. Otherwise the ambient tier, floored at BL_MED in demo.
// snap jumps straight to the target (boot).
void applyBacklight(bool snap = false) {
  const uint8_t target = cydBacklightTarget(quietHours, !displayAsleep(), demoMode, tierDuty(), BL_LOW, BL_MED);
  const uint32_t now = millis();
  if (snap) blRamp = {target, target, now, 0};
  else cydRampTo(blRamp, target, now, cydBacklightRampMs(quietHours, target));
  backlightTick();
}

#if AUTO_DIM
// Three tiers with hysteresis so the panel doesn't flicker at a boundary.
// `bright` is 0..4095 with higher = brighter room (already polarity-corrected).
void updateBlTier(int bright) {
  const int B_MED = 1200, B_FULL = 2600, HYST = 200;
  switch (blTier) {
    case 2:
      if (bright < B_FULL - HYST) blTier = bright < B_MED - HYST ? 0 : 1;
      break;
    case 1:
      if (bright > B_FULL + HYST) blTier = 2;
      else if (bright < B_MED - HYST) blTier = 0;
      break;
    default:
      if (bright > B_MED + HYST) blTier = bright > B_FULL + HYST ? 2 : 1;
      break;
  }
}
#endif

// ---- §3 glyphs -------------------------------------------------------------
// Shapes come from segments.h and positions from cyd_layout.h; both are checked on the host.

// A reading's group width at height h (digits plus the suffix cell), or 0 for a height with no metrics.
int digitGroupW(int h, int value, bool waiting) {
  const SegDigitSize *s = segDigitSize(h);
  if (!s) return 0;
  SegDigitLayout lay;
  segDigitLayout(s, value, waiting, 0, &lay);
  return lay.w;
}

// Seven-segment reading, right-aligned to `right` with its top at `top`. Unlit segments are `line` (the
// CYD's ghost), the suffix is `dim`; waiting draws a plain `dim` `--` with no ghosts (ghost eights behind
// it would read as a number; phone glyphInk). Returns the group's left edge.
template <typename D>
int drawDigits(D &dev, int right, int top, int h, int value, bool waiting, uint16_t col) {
  const SegDigitSize *s = segDigitSize(h);
  if (!s) {  // a height missing from segments.h: skip the glyph rather than dereference null
    Serial.printf("no digit metrics for h%d\n", h);
    return right;
  }
  SegDigitLayout lay;
  segDigitLayout(s, value, waiting, 0, &lay);
  const int x0 = right - lay.w;
  const uint16_t on = waiting ? COL_DIM : col;
  const uint16_t ghost = waiting ? COL_BG : COL_LINE;  // painted, not skipped, so a repaint clears old ink
  for (int c = 0; c < lay.cells; c++) {
    const int cx = x0 + lay.cellX[c];
    for (int k = 0; k < 7; k++) {
      const SegRect &r = s->seg[k];
      dev.fillRect(cx + r.x, top + r.y, r.w, r.h, ((lay.mask[c] >> k) & 1) ? on : ghost);
    }
  }
  const int sx = x0 + lay.suffixX;
  const int sy = top + lay.suffixY;
  if (lay.suffix == SEG_SUFFIX_PCT) {
    for (int k = 0; k < 2; k++) {
      const SegRect &d = s->pctDot[k];
      dev.fillRect(sx + d.x, sy + d.y, d.w, d.h, COL_DIM);
    }
    // The slash as clipped spans (cydSlashSpan): no anti-aliased ink outside the suffix cell.
    for (int y = 0; y < s->pctH; y++) {
      int a, b;
      if (cydSlashSpan(s->pctSlash, s->pctW, s->pctH, y, &a, &b)) dev.drawFastHLine(sx + a, sy + y, b - a, COL_DIM);
    }
  } else if (lay.suffix == SEG_SUFFIX_PLUS) {
    for (int k = 0; k < 2; k++) {
      const SegRect &p = s->plus[k];
      dev.fillRect(sx + p.x, sy + p.y, p.w, p.h, COL_DIM);
    }
  }
  return x0;
}

// A 20-cell bar at (x, y), at most w px wide (trimmed on the right), with the warn and crit ticks. Lit
// cells take the level colour and the last lit cell (the needle) is `text`; muted (stale, tracked) draws
// every lit mark and both ticks in `dim`. Waiting is an empty track with `dim` ticks (no reading, no level
// colour; phone glyphInk). The needle is repainted over the ticks, so a high threshold on a short bar
// cannot hide it; the ticks keep their 2 px overhangs.
template <typename D>
void drawBar(D &dev, int x, int y, int w, int h, int pct, bool waiting, uint16_t col, bool muted, int wa, int ca) {
  const int cell = segBarCell(w);
  const int trim = segBarTrim(w);
  const int lit = waiting ? 0 : segLitCount(pct, SEG_BAR_CELLS);
  const bool quiet = muted || waiting;
  const uint16_t litCol = quiet ? COL_DIM : col;
  const uint16_t needle = quiet ? COL_DIM : COL_TEXT;
  for (int i = 0; i < SEG_BAR_CELLS; i++) {
    const uint16_t c = i >= lit ? COL_LINE : (i == lit - 1 ? needle : litCol);
    dev.fillRect(x + i * (cell + SEG_BAR_GAP), y, cell, h, c);
  }
  const int tickY = y - SEG_TICK_BAR_OVERHANG;
  const int tickH = h + 2 * SEG_TICK_BAR_OVERHANG;
  dev.fillRect(x + segBarTickX(wa, trim), tickY, SEG_TICK_W, tickH, quiet ? COL_DIM : COL_WARN);
  dev.fillRect(x + segBarTickX(ca, trim), tickY, SEG_TICK_W, tickH, quiet ? COL_DIM : COL_CRIT);
  if (lit > 0) dev.fillRect(x + (lit - 1) * (cell + SEG_BAR_GAP), y, cell, h, needle);
}

// ---- §3 chrome ---------------------------------------------------------------

// Link lost: text and window codes go `dim` with the level colours (§3); `bg` and `line` stay.
uint16_t textInk() { return linkUp ? COL_TEXT : COL_DIM; }
uint16_t codeInk(bool muted) { return muted || !linkUp ? COL_DIM : COL_BLUE; }

// The clock, right-aligned in the 92x24 patch at the header's right end.
template <typename D>
void drawClockText(D &dev, const char *clock, int right, uint16_t ink) {
  dev.setTextDatum(MR_DATUM);
  dev.setTextColor(ink, COL_BG);
  dev.drawString(clock, right, CYD_HEADER_H / 2, 2);
}

// Header [0,24): the title in FONT2 (the phone's 75% `text`), cut at a character with `.` to the space
// before the clock patch minus 4 px; the clock; the rule at y 24. muted (title and clock in `dim`) is for the
// usage frames while the link is lost; the portal, joining and OTA screens keep the live colours.
template <typename D>
void drawHeader(D &dev, const char *clock, bool muted = false) {
  dev.fillRect(0, 0, scrW, CYD_HEADER_H, COL_BG);
  char title[sizeof(hdrTitle)];
  cydFitText(hdrTitle, cydTitleRight(scrW) - CYD_EDGE, [&dev](const char *s) { return (int)dev.textWidth(s, 2); },
             title, sizeof(title));
  dev.setTextDatum(ML_DATUM);
  dev.setTextColor(muted ? COL_DIM : dev.alphaBlend(191, COL_TEXT, COL_BG), COL_BG);
  dev.drawString(title, CYD_EDGE, CYD_HEADER_H / 2, 2);
  drawClockText(dev, clock, scrW - CYD_EDGE, muted ? COL_DIM : COL_TEXT);
  dev.drawFastHLine(0, CYD_HEADER_H, scrW, COL_LINE);
}

// 8 px L-arms in `line` at the four content corners (y 26 and H-27).
template <typename D>
void drawBrackets(D &dev, uint16_t col) {
  const int a = CYD_BRACKET_ARM;
  const int t = CYD_CONTENT_TOP;
  const int b = cydContentBottom(scrH) - 1;
  const int r = scrW - 1;
  dev.drawFastHLine(0, t, a, col);
  dev.drawFastVLine(0, t, a, col);
  dev.drawFastHLine(r - a + 1, t, a, col);
  dev.drawFastVLine(r, t, a, col);
  dev.drawFastHLine(0, b, a, col);
  dev.drawFastVLine(0, b - a + 1, a, col);
  dev.drawFastHLine(r - a + 1, b, a, col);
  dev.drawFastVLine(r, b - a + 1, a, col);
}

// Footer: rule at H-25; `DEMO` on the left; one pip per screen in the centre (none for a single feed);
// on the right LINK LOST hh:mm, NO FRESH DATA (both also take the centre), N ALERTS or NOMINAL. On cold
// start the right is empty.
template <typename D>
void drawFooter(D &dev, bool coldStart = false) {
  const int mid = cydFooterTop(scrH) + 12;
  dev.drawFastHLine(0, cydFooterRule(scrH), scrW, COL_LINE);
  if (demoMode) {
    dev.setTextDatum(ML_DATUM);
    dev.setTextColor(COL_DIM, COL_BG);
    dev.drawString("DEMO", CYD_EDGE, mid, 2);
  }
  // Only fresh, metered, non-ghost feeds speak for the footer (and set the alert colour).
  int eligible = 0;
  uint8_t worst = 0;
  for (int i = 0; i < feedCount; i++) {
    const FeedData &f = feeds[i];
    if (cydFeedState(f.nWins, f.stale, f.ghost) != CYD_STATE_NONE) continue;
    eligible++;
    if (f.lv > worst) worst = f.lv;
  }
  const uint8_t kind = cydFooterKind(coldStart, !linkUp, eligible, alerts);
  const bool takesCentre = kind == CYD_FOOT_LINK_LOST || kind == CYD_FOOT_NO_FRESH || kind == CYD_FOOT_EMPTY;
  const int pips = takesCentre ? 0 : cydPipCount(pageCount + feedCount, feedCount);
  for (int i = 0; i < pips; i++) {
    dev.fillRect(cydPipX(scrW, pips, i), mid - CYD_PIP_H / 2, CYD_PIP_W, CYD_PIP_H, i == screen ? COL_TEXT : COL_LINE);
  }
  char right[24] = "";
  uint16_t col = COL_DIM;
  if (kind == CYD_FOOT_LINK_LOST) {
    snprintf(right, sizeof(right), "LINK LOST %s", lastGoodHhmm);
    col = COL_WARN;
  } else if (kind == CYD_FOOT_NO_FRESH) {
    snprintf(right, sizeof(right), "NO FRESH DATA");
  } else if (kind == CYD_FOOT_ALERTS) {
    // Room from the pips' right edge (+6) to the right margin; only the number shows if the words miss it.
    const int left = pips ? cydPipX(scrW, pips, 0) + cydPipsWidth(pips) + 6 : scrW / 2;
    cydAlertText(right, sizeof(right), alerts, true);
    if ((int)dev.textWidth(right, 2) > scrW - CYD_EDGE - left) cydAlertText(right, sizeof(right), alerts, false);
    col = levelColor(worst < 1 ? 1 : worst);
  } else if (kind == CYD_FOOT_NOMINAL) {
    snprintf(right, sizeof(right), "NOMINAL");
  }
  if (right[0]) {
    dev.setTextDatum(MR_DATUM);
    dev.setTextColor(col, COL_BG);
    dev.drawString(right, scrW - CYD_EDGE, mid, 2);
  }
}

// ---- §3 roster ------------------------------------------------------------------

uint8_t feedState(const FeedData &f) { return cydFeedState(f.nWins, f.stale, f.ghost); }
bool feedMuted(uint8_t state) { return state == CYD_STATE_STALE || state == CYD_STATE_TRACKED; }
// Muted marks: a stale or tracked feed, or any feed while the link is lost (§3 "link lost with a last good frame").
bool marksMuted(uint8_t state) { return feedMuted(state) || !linkUp; }

int windowPcts(const FeedData &f, int *out) {
  for (int i = 0; i < f.nWins; i++) out[i] = f.w[i].pct;
  return f.nWins;
}

// The dial window (highest percent), or nullptr for a waiting feed.
const WinData *dialWin(const FeedData &f) {
  int pcts[3];
  const int i = cydDialWindow(pcts, windowPcts(f, pcts));
  return i < 0 ? nullptr : &f.w[i];
}

template <typename D>
void drawFitted(D &dev, const char *text, int x, int y, int maxW, int font) {
  char out[48];  // cydFitText's own working size, so a 32-byte status line is never cut by the buffer
  cydFitText(text, maxW, [&dev, font](const char *s) { return (int)dev.textWidth(s, font); }, out, sizeof(out));
  dev.drawString(out, x, y, font);
}

// The code/state column: a state word in `dim`, else the dial window's code in `accent` (`dim` if muted).
template <typename D>
void drawCodeOrState(D &dev, const FeedData &f, int x, int y, int maxW) {
  const uint8_t state = feedState(f);
  const WinData *dw = dialWin(f);
  dev.setTextDatum(TL_DATUM);
  dev.setTextColor(state != CYD_STATE_NONE ? COL_DIM : codeInk(false), COL_BG);
  drawFitted(dev, state != CYD_STATE_NONE ? cydStateWord(state) : (dw ? dw->k : ""), x, y, maxW, 2);
}

// Portrait, 2-4 feeds: big digits right-aligned to x 232, the name beside them, then bar lines.
template <typename D>
void drawRosterPortrait(D &dev) {
  const CydRosterP L = cydRosterPortrait(feedCount);
  int h[MAX_FEEDS], slotRight[MAX_FEEDS];
  bool font4 = true;  // one name that misses its slot in FONT4 drops the whole page to FONT2
  for (int i = 0; i < feedCount; i++) {
    const FeedData &f = feeds[i];
    const bool waiting = f.nWins == 0;
    h[i] = cydDigitH(L.h2, L.h3, f.worst, waiting);
    slotRight[i] = CYD_P_DIGIT_RIGHT - digitGroupW(h[i], f.worst, waiting) - 8;
    if ((int)dev.textWidth(f.name, 4) > slotRight[i] - CYD_EDGE) font4 = false;
  }
  const int font = font4 ? 4 : 2;
  for (int i = 0; i < feedCount; i++) {
    const FeedData &f = feeds[i];
    const int row = CYD_CONTENT_TOP + i * L.stride;
    const uint8_t state = feedState(f);
    const bool muted = marksMuted(state);
    const bool waiting = state == CYD_STATE_WAITING;
    drawDigits(dev, CYD_P_DIGIT_RIGHT, row + 4, h[i], f.worst, waiting, muted ? COL_DIM : levelColor(f.lv));
    dev.setTextDatum(ML_DATUM);
    dev.setTextColor(textInk(), COL_BG);
    drawFitted(dev, f.name, CYD_EDGE, row + 4 + h[i] / 2, slotRight[i] - CYD_EDGE, font);

    dev.setTextDatum(TR_DATUM);
    if (waiting) {
      // No windows yet: one synthetic line, an empty track and WAITING.
      const int y = row + L.lineTop;
      drawBar(dev, CYD_P_BAR_X, y + 3, CYD_P_BAR_RIGHT_STATE - CYD_P_BAR_X, CYD_P_BAR_H, 0, true, COL_LINE, false,
              f.wa, f.ca);
      dev.setTextColor(COL_DIM, COL_BG);
      dev.drawString(cydStateWord(state), CYD_P_DIGIT_RIGHT, y, 2);
      continue;
    }
    int pcts[3], lines[3], worstLine;
    const int nl = cydRosterLines(pcts, windowPcts(f, pcts), L.lines, lines, &worstLine);
    for (int j = 0; j < nl; j++) {
      const WinData &w = f.w[lines[j]];
      const int y = row + L.lineTop + j * L.linePitch;
      dev.setTextDatum(TL_DATUM);
      dev.setTextColor(muted ? COL_DIM : COL_BLUE, COL_BG);
      dev.drawString(w.k, CYD_EDGE, y, 2);
      // Right text: the worst line carries the state word, else its reset (none for BAL or a missing
      // reset); other lines carry their value.
      char text[12];
      uint16_t textCol = COL_DIM;
      if (j == worstLine && state != CYD_STATE_NONE) {
        snprintf(text, sizeof(text), "%s", cydStateWord(state));
      } else if (j == worstLine && strcmp(w.k, "BAL") != 0 && w.resetMin >= 0) {
        cydDurShort(text, sizeof(text), w.resetMin);
      } else {
        cydPctText(text, sizeof(text), w.pct);
        textCol = muted ? COL_DIM : levelColor(w.lv);
      }
      dev.setTextDatum(TR_DATUM);
      dev.setTextColor(textCol, COL_BG);
      dev.drawString(text, CYD_P_DIGIT_RIGHT, y, 2);
      const int barRight = cydPortraitBarRight((int)dev.textWidth(text, 2), state != CYD_STATE_NONE);
      drawBar(dev, CYD_P_BAR_X, y + 3, barRight - CYD_P_BAR_X, CYD_P_BAR_H, w.pct, false, levelColor(w.lv), muted,
              f.wa, f.ca);
    }
  }
}

// Portrait, 5-8 feeds (stride 33): name, code or state, value; an 8 px bar below.
template <typename D>
void drawRosterPortraitDense(D &dev) {
  for (int i = 0; i < feedCount; i++) {
    const FeedData &f = feeds[i];
    const int row = CYD_CONTENT_TOP + i * CYD_P_DENSE_STRIDE;
    const uint8_t state = feedState(f);
    const bool muted = marksMuted(state);
    const bool waiting = state == CYD_STATE_WAITING;
    const WinData *dw = dialWin(f);
    dev.setTextDatum(TL_DATUM);
    dev.setTextColor(textInk(), COL_BG);
    drawFitted(dev, f.name, CYD_EDGE, row + 2, CYD_P_DENSE_NAME_RIGHT - CYD_EDGE, 2);
    drawCodeOrState(dev, f, CYD_P_DENSE_CODE_X, row + 2, CYD_P_DENSE_CODE_W);
    char value[8];
    if (waiting) snprintf(value, sizeof(value), "--");
    else cydPctText(value, sizeof(value), f.worst);
    dev.setTextDatum(TR_DATUM);
    dev.setTextColor(waiting || muted ? COL_DIM : levelColor(f.lv), COL_BG);
    dev.drawString(value, CYD_P_DIGIT_RIGHT, row + 2, 2);
    drawBar(dev, CYD_P_DENSE_BAR_X, row + 22, CYD_P_DENSE_BAR_RIGHT - CYD_P_DENSE_BAR_X, CYD_P_DENSE_BAR_H,
            dw ? dw->pct : 0, waiting, dw ? levelColor(dw->lv) : COL_LINE, muted, f.wa, f.ca);
  }
}

// Landscape, 2-4 feeds: one centred column; name, code or state over a bar, digits right-aligned to x 312.
template <typename D>
void drawRosterLandscape(D &dev) {
  bool font4 = true;
  for (int i = 0; i < feedCount; i++) {
    if ((int)dev.textWidth(feeds[i].name, 4) > CYD_L_NAME_RIGHT - CYD_EDGE) font4 = false;
  }
  const int font = font4 ? 4 : 2;
  for (int i = 0; i < feedCount; i++) {
    const FeedData &f = feeds[i];
    const int row = cydRosterLandscapeRow(feedCount, i);
    const uint8_t state = feedState(f);
    const bool muted = marksMuted(state);
    const bool waiting = state == CYD_STATE_WAITING;
    const WinData *dw = dialWin(f);
    dev.setTextDatum(TL_DATUM);
    dev.setTextColor(textInk(), COL_BG);
    drawFitted(dev, f.name, CYD_EDGE, row + 4, CYD_L_NAME_RIGHT - CYD_EDGE, font);
    // The code column runs to the digits' widest possible left edge (312 - 60), less a gap.
    drawCodeOrState(dev, f, CYD_L_CODE_X, row + 4, CYD_L_DIGIT_RIGHT - 60 - 4 - CYD_L_CODE_X);
    drawBar(dev, CYD_L_BAR_X, row + 24, CYD_L_BAR_RIGHT - CYD_L_BAR_X, CYD_L_BAR_H, dw ? dw->pct : 0, waiting,
            dw ? levelColor(dw->lv) : COL_LINE, muted, f.wa, f.ca);
    const int dh = cydDigitH(CYD_L_H2, CYD_L_H3, f.worst, waiting);
    drawDigits(dev, CYD_L_DIGIT_RIGHT, row + 4, dh, f.worst, waiting, muted ? COL_DIM : levelColor(f.lv));
  }
}

// Landscape, 5-8 feeds: 148x47 cells in two columns, in reading order.
template <typename D>
void drawRosterLandscapeDense(D &dev) {
  for (int i = 0; i < feedCount; i++) {
    const FeedData &f = feeds[i];
    const int x = cydLandscapeCellX(i);
    const int row = cydLandscapeCellY(i);
    const uint8_t state = feedState(f);
    const bool muted = marksMuted(state);
    const bool waiting = state == CYD_STATE_WAITING;
    const WinData *dw = dialWin(f);
    char value[8];
    if (waiting) snprintf(value, sizeof(value), "--");
    else cydPctText(value, sizeof(value), f.worst);
    const int valueW = dev.textWidth(value, 2);
    dev.setTextDatum(TR_DATUM);
    dev.setTextColor(waiting || muted ? COL_DIM : levelColor(f.lv), COL_BG);
    dev.drawString(value, x + CYD_L_CELL_W, row + 4, 2);
    dev.setTextDatum(TL_DATUM);
    dev.setTextColor(textInk(), COL_BG);
    drawFitted(dev, f.name, x, row + 4, CYD_L_CELL_W - valueW - 6, 2);
    drawCodeOrState(dev, f, x, row + 26, 56);
    drawBar(dev, x + 60, row + 30, 79, CYD_L_BAR_H, dw ? dw->pct : 0, waiting, dw ? levelColor(dw->lv) : COL_LINE,
            muted, f.wa, f.ca);
  }
}

// The roster: every feed on one page (the server's sort puts the subscription tier first). Up to 4 feeds
// get big digits; 5-8 go dense.
template <typename D>
void drawRosterScreen(D &dev) {
  dev.fillScreen(COL_BG);
  drawHeader(dev, clockStr, !linkUp);
  drawBrackets(dev, COL_LINE);
  if (feedCount == 0) {
    const int mid = (CYD_CONTENT_TOP + cydContentBottom(scrH)) / 2;
    dev.setTextDatum(MC_DATUM);
    dev.setTextColor(textInk(), COL_BG);
    dev.drawString("NO FEEDS", scrW / 2, mid - 20, 4);
    dev.setTextColor(COL_DIM, COL_BG);
    dev.drawString("Open /config on your server", scrW / 2, mid + 10, 2);
    dev.drawString("Add a feed or turn on demo mode", scrW / 2, mid + 30, 2);
  } else if (landscape) {
    if (feedCount <= 4) drawRosterLandscape(dev);
    else drawRosterLandscapeDense(dev);
  } else {
    if (feedCount <= 4) drawRosterPortrait(dev);
    else drawRosterPortraitDense(dev);
  }
  drawFooter(dev);
}

// ---- §3 detail pages ------------------------------------------------------------
// Geometry from cydDetail() (SEG_DIALS and the §3 tables); host-checked in cyd_layout_test.cpp.

// The 30-segment arc (§1): lit segments take the level colour, the last lit one (the needle) is `text`, and
// unlit ones are `line`. Muted and waiting draw every lit mark and both ticks in `dim`, as drawBar does.
// wa < 0 skips the ticks (cold start knows no thresholds). Every segment is painted, so a repaint clears old
// ink. Square ends throughout (§3 buffer rule 6).
template <typename D>
void drawDial(D &dev, const CydDetail &d, int pct, bool waiting, uint16_t col, bool muted, int wa, int ca) {
  const int lit = waiting ? 0 : segLitCount(pct, SEG_DIAL_COUNT);
  const bool quiet = muted || waiting;
  const uint16_t litCol = quiet ? COL_DIM : col;
  const uint16_t needle = quiet ? COL_DIM : COL_TEXT;
  for (int i = 0; i < SEG_DIAL_COUNT; i++) {
    const uint32_t a0 = segDialStartDeg(i);
    const uint16_t c = i >= lit ? COL_LINE : (i == lit - 1 ? needle : litCol);
    dev.drawSmoothArc(d.cx, d.cy, d.r, d.ir, a0, a0 + SEG_DIAL_LIT_DEG, c, COL_BG, false);
  }
  if (wa < 0) return;
  // Ticks sit outside the ring (r+2 to r+8), so nothing has to be repainted over them.
  const int marks[2] = {wa, ca};
  const uint16_t inks[2] = {quiet ? COL_DIM : COL_WARN, quiet ? COL_DIM : COL_CRIT};
  for (int k = 0; k < 2; k++) {
    float x0, y0, x1, y1;
    cydDialTick(d, marks[k], &x0, &y0, &x1, &y1);
    dev.drawWideLine(x0, y0, x1, y1, SEG_TICK_W, inks[k], COL_BG);
  }
}

// The dial's reading, middle-centred on the digit datum, at the two- or three-digit size.
template <typename D>
void drawDetailDigits(D &dev, const CydDetail &d, int value, bool waiting, uint16_t col) {
  const int h = cydDigitH(d.h2, d.h3, value, waiting);
  const int right = cydCentredRight(d.digitCx, digitGroupW(h, value, waiting));
  drawDigits(dev, right, d.digitCy - h / 2, h, value, waiting, col);
}

// The name: FONT4 at the name datum when it fits the slot, else FONT2 on the same middle, trimmed.
template <typename D>
void drawDetailName(D &dev, const CydDetail &d, const char *name, uint16_t col) {
  const int slot = d.nameRight - CYD_EDGE;
  dev.setTextDatum(TL_DATUM);
  dev.setTextColor(col, COL_BG);
  if ((int)dev.textWidth(name, 4) <= slot) dev.drawString(name, CYD_EDGE, d.nameY4, 4);
  else drawFitted(dev, name, CYD_EDGE, d.nameY2, slot, 2);
}

// The status slot under the window word: FONT2, middle-centred, trimmed to 224 (portrait) or 152 px.
template <typename D>
void drawDetailStatus(D &dev, const CydDetail &d, const char *text, uint16_t col) {
  if (!text[0]) return;
  dev.setTextDatum(MC_DATUM);
  dev.setTextColor(col, COL_BG);
  drawFitted(dev, text, d.cx, d.statusCy, d.statusW, 2);
}

// One feed's page: name, dial, digits, window word and status slot, then the other windows as rows
// (portrait) or the right column (landscape); a one-window feed shows `used / limit` there instead.
// With the link down the page renders muted: every level colour, digit and text goes `dim`.
template <typename D>
void drawDetailScreen(D &dev, int idx) {
  const FeedData &f = feeds[idx];
  const CydDetail d = cydDetail(landscape);
  const uint8_t state = feedState(f);
  const bool waiting = state == CYD_STATE_WAITING;
  const bool muted = marksMuted(state);
  const WinData *dw = dialWin(f);
  const int pct = dw ? dw->pct : 0;
  const uint16_t col = muted ? COL_DIM : levelColor(dw ? dw->lv : f.lv);

  dev.fillScreen(COL_BG);
  drawHeader(dev, clockStr, !linkUp);
  drawBrackets(dev, COL_LINE);
  drawDetailName(dev, d, f.name, textInk());
  drawDial(dev, d, pct, waiting, col, muted, f.wa, f.ca);
  drawDetailDigits(dev, d, pct, waiting, col);
  if (dw) {
    dev.setTextDatum(MC_DATUM);
    dev.setTextColor(codeInk(muted), COL_BG);
    dev.drawString(cydWindowLabel(dw->k, CYD_WORD_MAX_W, [&dev](const char *s) { return (int)dev.textWidth(s, 2); }),
                   d.cx, d.wordCy, 2);
  }
  char status[32];
  const uint8_t kind =
      cydStatusText(status, sizeof(status), state, f.eta, dw ? dw->k : nullptr, dw ? dw->resetMin : -1, f.worstDisp);
  drawDetailStatus(dev, d, status, kind == CYD_STATUS_ETA && linkUp ? COL_WARN : COL_DIM);

  if (f.nWins == 1) {
    char ul[28];
    // Dollars on a usd feed, or for a BAL window on any feed (the server's dollar() rule).
    cydUsedLimit(ul, sizeof(ul), f.w[0].used, f.w[0].limit, !strcmp(f.unit, "usd") || !strcmp(f.w[0].k, "BAL"));
    dev.setTextColor(COL_DIM, COL_BG);
    if (landscape) {
      dev.setTextDatum(TL_DATUM);
      drawFitted(dev, ul, CYD_DL_COL_X, CYD_DL_BLOCK_TOP, CYD_DL_COL_RIGHT - CYD_DL_COL_X, 2);
    } else {
      dev.setTextDatum(TC_DATUM);
      drawFitted(dev, ul, d.cx, CYD_DP_ROW_TOP, d.statusW, 2);
    }
  }
  int pcts[3], rows[2];
  const int nr = cydDetailRows(pcts, windowPcts(f, pcts), rows);
  for (int j = 0; j < nr; j++) {
    const WinData &w = f.w[rows[j]];
    char value[8], right[12] = "";
    cydPctText(value, sizeof(value), w.pct);
    // A state word on every row (the phone's rowResetText), else the single-unit reset; BAL has none.
    if (state != CYD_STATE_NONE) snprintf(right, sizeof(right), "%s", cydStateWord(state));
    else if (strcmp(w.k, "BAL") != 0 && w.resetMin >= 0) cydDurShort(right, sizeof(right), w.resetMin);
    const uint16_t valueCol = muted ? COL_DIM : levelColor(w.lv);
    if (landscape) {
      const int top = cydDetailBlockTop(j);
      dev.setTextDatum(TL_DATUM);
      dev.setTextColor(codeInk(muted), COL_BG);
      dev.drawString(w.k, CYD_DL_COL_X, top, 2);
      dev.setTextDatum(TR_DATUM);
      dev.setTextColor(valueCol, COL_BG);
      dev.drawString(value, CYD_DL_COL_RIGHT, top, 2);
      drawBar(dev, CYD_DL_COL_X, top + CYD_DL_BAR_DY, CYD_DL_COL_RIGHT - CYD_DL_COL_X, CYD_DL_BAR_H, w.pct, false,
              levelColor(w.lv), muted, f.wa, f.ca);
      if (right[0]) {
        dev.setTextDatum(TL_DATUM);
        dev.setTextColor(COL_DIM, COL_BG);
        dev.drawString(right, CYD_DL_COL_X, top + CYD_DL_TEXT_DY, 2);
      }
    } else {
      const int top = cydDetailRowTop(j);
      dev.setTextDatum(TL_DATUM);
      dev.setTextColor(codeInk(muted), COL_BG);
      dev.drawString(w.k, CYD_EDGE, top, 2);
      dev.setTextDatum(TR_DATUM);
      dev.setTextColor(valueCol, COL_BG);
      dev.drawString(value, CYD_DP_PCT_RIGHT, top, 2);
      int rightW = 0;
      if (right[0]) {
        dev.setTextColor(COL_DIM, COL_BG);
        dev.drawString(right, CYD_DP_TEXT_RIGHT, top, 2);
        rightW = dev.textWidth(right, 2);
      }
      const int barRight = cydDetailRowBarRight(rightW);
      drawBar(dev, CYD_DP_BAR_X, cydLineBarTop(top, CYD_DP_BAR_H), barRight - CYD_DP_BAR_X, CYD_DP_BAR_H, w.pct, false,
              levelColor(w.lv), muted, f.wa, f.ca);
    }
  }
  drawFooter(dev);
}

// Cold start (no good payload yet): LINK LOST in FONT4 `warn` at the name datum, an unlit dial with a `dim`
// `--`, and the reason in `dim` in the status slot. The footer right stays empty. Nothing animates.
template <typename D>
void drawColdStart(D &dev) {
  const CydDetail d = cydDetail(landscape);
  dev.fillScreen(COL_BG);
  drawHeader(dev, clockStr, !linkUp);
  drawBrackets(dev, COL_LINE);
  dev.setTextDatum(TL_DATUM);
  dev.setTextColor(COL_WARN, COL_BG);
  dev.drawString("LINK LOST", CYD_EDGE, d.nameY4, 4);
  drawDial(dev, d, 0, true, COL_LINE, false, -1, -1);
  drawDetailDigits(dev, d, 0, true, COL_DIM);
  drawDetailStatus(dev, d, linkDownMsg, COL_DIM);
  drawFooter(dev, true);
}

// Screen 0 is the roster; screen 1 + i is feed i's detail page. One feed is pinned to its detail page.
template <typename D>
void renderScreen(D &dev) {
  if (cydFrameMode(linkUp, haveGood) == CYD_FRAME_COLD) {
    drawColdStart(dev);
  } else if (!cydRosterShown(feedCount)) {
    drawDetailScreen(dev, 0);
  } else if (screen >= pageCount && screen < pageCount + feedCount) {
    drawDetailScreen(dev, screen - pageCount);
  } else {
    drawRosterScreen(dev);
  }
}

void renderCurrent() {
  lastClock[0] = 0;
  if (sprOk) {
    renderScreen(spr);
    spr.pushSprite(0, 0);
  } else {
    renderScreen(tft);
  }
  linkFrameShown = !linkUp;
  strncpy(lastClock, clockStr, sizeof(lastClock) - 1);
  lastClock[sizeof(lastClock) - 1] = 0;
}

// A failed poll. The current page re-renders muted (or cold start, without a last good payload), pushed once
// per transition rather than on every failed poll; cold start also re-pushes when its printed reason changes.
// In quiet hours nothing is pushed: the BOOT wake renders it.
void showLinkDown(const char *msg) {
  const bool wasUp = linkUp;
  const bool reasonChanged = strcmp(msg, linkDownMsg) != 0;
  linkUp = false;
  if (msg != linkDownMsg) strlcpy(linkDownMsg, msg, sizeof(linkDownMsg));
  applyStatusLed();
  lastFrameSig = "";
  makeSprite();  // §4 buffer rule 1: every fetch exit gets its sprite back, pushed or not
  if (displayAsleep()) {
    linkFrameShown = false;
    return;
  }
  const bool cold = cydFrameMode(linkUp, haveGood) == CYD_FRAME_COLD;
  if (!cydLinkLostPush(wasUp, linkFrameShown, cold, reasonChanged)) return;
  renderCurrent();
}

void showHttpDown() {
  char msg[16];
  snprintf(msg, sizeof(msg), "http %d", lastHttp);
  showLinkDown(msg);
}

// Every local repaint (buttons, touch, wake, reset cancel) goes through here. With the link down,
// renderScreen draws the muted frame (or cold start), so old numbers never pass for live ones.
void repaint() {
  makeSprite();
  renderCurrent();
}

// A quiet-hours wake: one static render, then the ramp up to BL_LOW (frame first, so the pre-quiet frame never
// shows). The panel stays static for the 30 s: no auto-rotate; polls and the clock still update it.
void startWake() {
  wakeActive = true;
  wakeStartMs = millis();
  repaint();
  applyBacklight();
}

void paintClock() {
  if (!strcmp(clockStr, lastClock)) return;
  strncpy(lastClock, clockStr, sizeof(lastClock) - 1);
  lastClock[sizeof(lastClock) - 1] = 0;
  // Repaint only the 92x24 clock patch once per second, without blinking the display. The patch ends
  // above the header rule at y 24.
  TFT_eSprite cs = TFT_eSprite(&tft);
  if (cs.createSprite(CYD_CLOCK_PATCH_W, CYD_HEADER_H)) {
    cs.fillSprite(COL_BG);
    drawClockText(cs, clockStr, CYD_CLOCK_PATCH_W - CYD_EDGE, textInk());
    cs.pushSprite(scrW - CYD_CLOCK_PATCH_W, 0);
    cs.deleteSprite();
  } else {
    tft.fillRect(scrW - CYD_CLOCK_PATCH_W, 0, CYD_CLOCK_PATCH_W, CYD_HEADER_H, COL_BG);
    drawClockText(tft, clockStr, scrW - CYD_EDGE, textInk());
  }
}

// ---- NVS config ------------------------------------------------------------

void loadConfig() {
  // Missing keys fall back to the secrets.h defines (or the empty defaults),
  // so an un-provisioned board with a filled-in secrets.h boots straight up
  // and a portal save always wins afterwards.
  prefs.begin("quotacfg", false);
  String s;
  s = prefs.getString("ssid", WIFI_SSID);
  strlcpy(cfgSsid, s.c_str(), sizeof(cfgSsid));
  s = prefs.getString("pass", WIFI_PASS);
  strlcpy(cfgPass, s.c_str(), sizeof(cfgPass));
  s = prefs.getString("host", QUOTA_HOST);
  strlcpy(cfgHost, s.c_str(), sizeof(cfgHost));
  s = prefs.getString("path", QUOTA_PATH);
  strlcpy(cfgPath, s.c_str(), sizeof(cfgPath));
  s = prefs.getString("token", QUOTA_TOKEN);
  strlcpy(cfgToken, s.c_str(), sizeof(cfgToken));
  s = prefs.getString("otap", QUOTA_OTA_PASS);
  strlcpy(cfgOtaPass, s.c_str(), sizeof(cfgOtaPass));
  cfgPort = (uint16_t)prefs.getUInt("port", QUOTA_PORT);
  cfgTls = prefs.getBool("tls", TLS_DEFAULT);
  forcePortal = prefs.getBool("fp", false);
  prefs.end();
}

void factoryReset() {
  // Wipe everything, then flag the portal so a filled-in secrets.h can't
  // silently re-provision past the reset. A portal save clears the flag.
  prefs.begin("quotacfg", false);
  prefs.clear();
  prefs.putBool("fp", true);
  prefs.end();
  Serial.println("factory reset: nvs wiped, rebooting into portal");
  tft.fillScreen(COL_BG);
  tft.setTextDatum(MC_DATUM);
  tft.setTextColor(COL_CRIT, COL_BG);
  tft.drawString("FACTORY RESET", scrW / 2, scrH / 2 - 10, 4);
  delay(800);
  ESP.restart();
}

void drawResetCountdown(int secsLeft) {
  int bx = scrW / 2 - 100, by = scrH / 2 - 40;
  tft.fillRect(bx, by, 200, 80, COL_PANEL);
  tft.drawRect(bx, by, 200, 80, COL_CRIT);
  tft.setTextDatum(MC_DATUM);
  tft.setTextColor(COL_CRIT, COL_PANEL);
  char b[24];
  snprintf(b, sizeof(b), "RESET IN %d", secsLeft);
  tft.drawString(b, scrW / 2, by + 28, 4);
  tft.setTextColor(COL_TEXT, COL_PANEL);
  tft.drawString("RELEASE TO CANCEL", scrW / 2, by + 60, 2);
}

// ---- Captive portal ---------------------------------------------------------

String htmlEscape(const char *v) {
  String out;
  for (const char *p = v; *p; p++) {
    if (*p == '&') out += "&amp;";
    else if (*p == '<') out += "&lt;";
    else if (*p == '>') out += "&gt;";
    else if (*p == '"') out += "&quot;";
    else out += *p;
  }
  return out;
}

void refreshScan() {
  int n = WiFi.scanNetworks();  // blocking, ~2-3s; results cached
  scanOptions = "";
  for (int i = 0; i < n && i < 16; i++) {
    String ssid = WiFi.SSID(i);
    if (!ssid.length()) continue;
    String esc = htmlEscape(ssid.c_str());
    scanOptions += "<option value=\"" + esc + "\"";
    if (ssid == cfgSsid) scanOptions += " selected";
    scanOptions += ">" + esc + " (" + String(WiFi.RSSI(i)) + " dBm)</option>";
  }
  WiFi.scanDelete();
  lastScanMs = millis();
}

void handlePortalRoot() {
  if (!scanOptions.length() || millis() - lastScanMs > 15000) refreshScan();
  String page;
  page.reserve(3500);
  page += F(
      "<!doctype html><html><head><meta charset=utf-8>"
      "<meta name=viewport content=\"width=device-width,initial-scale=1\">"
      "<title>Usage Monitor Setup</title><style>"
      "body{font-family:monospace;background:#040a12;color:#bce2ff;margin:0;padding:16px;max-width:420px}"
      "h1{color:#36ff9a;font-size:18px;letter-spacing:2px;margin:4px 0 16px}"
      "label{display:block;margin-top:12px;font-size:12px;color:#5f8aa8}"
      "input,select{width:100%;box-sizing:border-box;padding:8px;background:#0a1a28;"
      "border:1px solid #12344c;color:#bce2ff;border-radius:2px;font-family:inherit}"
      "input[type=checkbox]{width:auto}"
      "button{margin-top:18px;width:100%;padding:10px;background:#36ff9a;border:0;"
      "color:#040a12;font-weight:bold;font-family:inherit}"
      ".row{display:flex;gap:8px}.row>div{flex:1}"
      "small{color:#5f8aa8}"
      "</style></head><body><h1>USAGE MONITOR SETUP</h1>"
      "<form method=POST action=/save>"
      "<label>Wi-Fi network (2.4 GHz)</label><select name=ssid>");
  page += scanOptions;
  page += F(
      "<option value=\"\">-- other / hidden --</option></select>"
      "<label>...or type the network name</label><input name=ssid2 autocapitalize=off>"
      "<label>Wi-Fi password <small>(blank for open networks)</small></label>"
      "<input type=password name=pass>"
      "<label>Server host <small>(companion server IP or domain)</small></label>"
      "<input name=host autocapitalize=off value=\"");
  page += htmlEscape(cfgHost);
  page += F("\"><div class=row><div><label>Port</label><input name=port inputmode=numeric value=\"");
  page += String(cfgPort);
  page += F("\"></div><div><label>Path</label><input name=path autocapitalize=off value=\"");
  page += htmlEscape(cfgPath);
  page += F(
      "\"></div></div>"
      "<label>Device token <small>(optional; must match DEVICE_TOKEN on the server)</small></label>"
      "<input type=password name=token autocomplete=off placeholder=\"");
  // Saved secrets are never sent back to the browser: blank keeps them.
  page += cfgToken[0] ? F("saved - leave blank to keep") : F("not set");
  page += F("\">");
  if (cfgToken[0]) page += F("<label><input type=checkbox name=cleartok value=1> Clear saved token</label>");
  page += F("<label><input type=checkbox name=tls value=1");
  if (cfgTls) page += F(" checked");
  page += F(
      "> Poll over HTTPS (TLS)</label>"
      "<small>The stock firmware encrypts but does not verify the server's certificate"
      " unless you build it with QUOTA_TLS_CA.</small>"
      "<label>OTA update password <small>(optional, 8-32 characters, different from the"
      " token. Without it, over-the-air updates stay disabled)</small></label>"
      "<input type=password name=otap autocomplete=off placeholder=\"");
  page += cfgOtaPass[0] ? F("saved - leave blank to keep") : F("not set");
  page += F("\">");
  if (cfgOtaPass[0]) page += F("<label><input type=checkbox name=clearota value=1> Clear saved OTA password</label>");
  page += F(
      "<button>Save &amp; reboot</button></form>"
      "<p><small>Held BOOT for 10s at any time = factory reset back to this page.</small></p>"
      "</body></html>");
  portalServer.send(200, "text/html", page);
}

void handlePortalSave() {
  String ssid = portalServer.arg("ssid2");
  ssid.trim();
  if (!ssid.length()) ssid = portalServer.arg("ssid");
  ssid.trim();
  String pass = portalServer.arg("pass");
  String host = portalServer.arg("host");
  host.trim();
  String path = portalServer.arg("path");
  path.trim();
  if (!path.length()) path = "/api/device";
  if (path[0] != '/') path = "/" + path;
  long port = portalServer.arg("port").toInt();
  String token = portalServer.arg("token");
  token.trim();
  if (!token.length() && !portalServer.hasArg("cleartok")) token = cfgToken;  // blank = keep
  String otap = portalServer.arg("otap");
  otap.trim();
  if (!otap.length() && !portalServer.hasArg("clearota")) otap = cfgOtaPass;  // blank = keep
  bool tls = portalServer.hasArg("tls");

  if (!ssid.length() || ssid.length() > 32 || !host.length() || port < 1 || port > 65535) {
    portalServer.send(400, "text/html",
                      F("<html><body style=\"font-family:monospace;background:#040a12;color:#ff4d5e\">"
                        "<p>Need a Wi-Fi network, a server host, and a port between 1 and 65535."
                        " Go back and try again.</p></body></html>"));
    return;
  }
  if (token.length() >= sizeof(cfgToken) ||
      (otap.length() && (otap.length() < 8 || otap.length() >= sizeof(cfgOtaPass) || otap == token))) {
    portalServer.send(400, "text/html",
                      F("<html><body style=\"font-family:monospace;background:#040a12;color:#ff4d5e\">"
                        "<p>The OTA password must be 8-32 characters and different from the device"
                        " token (the token is at most 64). Go back and try again.</p></body></html>"));
    return;
  }

  prefs.begin("quotacfg", false);
  prefs.putString("ssid", ssid);
  prefs.putString("pass", pass);
  prefs.putString("host", host);
  prefs.putString("path", path);
  prefs.putUInt("port", (uint32_t)port);
  prefs.putString("token", token);
  prefs.putString("otap", otap);
  prefs.putBool("tls", tls);
  prefs.putBool("fp", false);
  prefs.end();

  portalServer.send(200, "text/html",
                    F("<html><body style=\"font-family:monospace;background:#040a12;color:#36ff9a\">"
                      "<p>Saved. Rebooting to join your network &mdash; reconnect this device"
                      " to your normal Wi-Fi.</p></body></html>"));
  Serial.printf("portal save: ssid=%s host=%s:%ld%s tls=%d\n", ssid.c_str(), host.c_str(), port,
                path.c_str(), (int)tls);
  tft.fillScreen(COL_BG);
  tft.setTextDatum(MC_DATUM);
  tft.setTextColor(COL_GREEN, COL_BG);
  tft.drawString("SAVED", 120, 140, 4);
  tft.setTextColor(COL_DIM, COL_BG);
  tft.drawString("rebooting...", 120, 175, 2);
  delay(1200);
  ESP.restart();
}

// Any unknown URL (including every OS captive-portal probe) bounces to the
// portal page, which is what makes phones auto-open the setup sheet.
void handlePortalRedirect() {
  portalServer.sendHeader("Location", "http://192.168.4.1/", true);
  portalServer.send(302, "text/plain", "");
}

void drawPortalScreen() {
  dropSprite();
  tft.fillScreen(COL_BG);
  drawHeader(tft, "--:--:--");
  tft.setTextDatum(MC_DATUM);
  tft.setTextColor(COL_GREEN, COL_BG);
  tft.drawString("SETUP MODE", 120, 62, 4);
  tft.setTextColor(COL_TEXT, COL_BG);
  tft.drawString("1. Join this Wi-Fi:", 120, 100, 2);
  tft.setTextColor(COL_BLUE, COL_BG);
  tft.drawString(apName, 120, 122, 2);
  tft.setTextColor(COL_TEXT, COL_BG);
  tft.drawString("password:", 120, 146, 2);
  tft.setTextColor(COL_WARN, COL_BG);
  tft.drawString(apPass, 120, 172, 4);
  tft.setTextColor(COL_TEXT, COL_BG);
  tft.drawString("2. If no page pops up,", 120, 208, 2);
  tft.drawString("open http://192.168.4.1", 120, 228, 2);
  if (portalNote[0]) {
    tft.setTextColor(COL_WARN, COL_BG);
    tft.drawString(portalNote, 120, 258, 2);
  }
  tft.setTextColor(COL_DIM, COL_BG);
  tft.drawString("HOLD BOOT 10s = FACTORY RESET", 120, 285, 1);
}

void newApPassword() {
  // No 0/O/1/I/L: the password is read off the panel and typed on a phone.
  static const char alphabet[] = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
  for (size_t i = 0; i < sizeof(apPass) - 1; i++) apPass[i] = alphabet[esp_random() % (sizeof(alphabet) - 1)];
  apPass[sizeof(apPass) - 1] = 0;
}

void startPortal(const char *note, bool retrySaved) {
  portalMode = true;
  portalRetry = retrySaved;
  portalRetryAt = millis() + PORTAL_RETRY_MS;
  strlcpy(portalNote, note ? note : "", sizeof(portalNote));
  WiFi.disconnect(true);
  WiFi.mode(WIFI_AP_STA);  // STA half lets the portal scan for networks
  refreshScan();
  // WPA2, not an open network: the form carries your home Wi-Fi password.
  newApPassword();
  WiFi.softAP(apName, apPass);
  delay(100);
  portalDns.start(53, "*", WiFi.softAPIP());
  portalServer.on("/", handlePortalRoot);
  portalServer.on("/save", HTTP_POST, handlePortalSave);
  portalServer.onNotFound(handlePortalRedirect);
  portalServer.begin();
  drawPortalScreen();
#if STATUS_LED
  // Dim blue marks setup mode without claiming "connected + nominal".
  ledDuty(LED_R_PIN, 0);
  ledDuty(LED_G_PIN, 0);
  ledDuty(LED_B_PIN, 60);
#endif
  Serial.printf("portal up: ap=%s url=http://%s/\n", apName, WiFi.softAPIP().toString().c_str());
}

// ---- OTA --------------------------------------------------------------------

void setupOta() {
  ArduinoOTA.setHostname(otaHost);
  // The OTA password is its own secret: the device token travels in every
  // poll, so reusing it would let anyone who sniffs one poll reflash the board.
  const char *pw = cfgOtaPass;
  if (!pw[0]) {
    // Never expose an unauthenticated updater. Set an OTA password through
    // the portal to turn this on.
    Serial.println("ota disabled: no OTA password set");
    return;
  }
  ArduinoOTA.setPassword(pw);
  ArduinoOTA.onStart([]() {
    otaActive = true;
    linkFrameShown = false;  // the OTA screen replaces any link-lost frame, so a failed OTA must push one again
    dropSprite();
    tft.fillScreen(COL_BG);
    drawHeader(tft, "--:--:--");
    tft.setTextDatum(MC_DATUM);
    tft.setTextColor(COL_GREEN, COL_BG);
    tft.drawString("OTA UPDATE", scrW / 2, scrH / 2 - 40, 4);
    tft.drawRect(scrW / 2 - 100, scrH / 2, 200, 14, COL_LINE);
    Serial.println("ota start");
  });
  ArduinoOTA.onProgress([](unsigned int prog, unsigned int total) {
    int fill = total ? (int)((uint64_t)prog * 196 / total) : 0;
    tft.fillRect(scrW / 2 - 98, scrH / 2 + 2, fill, 10, COL_GREEN);
  });
  ArduinoOTA.onEnd([]() {
    tft.setTextDatum(MC_DATUM);
    tft.setTextColor(COL_DIM, COL_BG);
    tft.drawString("flashed - rebooting", scrW / 2, scrH / 2 + 35, 2);
    Serial.println("ota done");
  });
  ArduinoOTA.onError([](ota_error_t err) {
    otaActive = false;
    Serial.printf("ota error %u\n", (unsigned)err);
    showLinkDown("ota failed");
  });
  ArduinoOTA.begin();
  otaReady = true;
  Serial.printf("ota ready: hostname=%s (espota, auth required)\n", otaHost);
}

void parseFeeds(JsonDocument &doc) {
  // The page that was showing, so the selected detail page can follow its feed id (§3 detail selection).
  const bool onDetail = screen >= pageCount && screen < pageCount + feedCount;
  const int oldIndex = onDetail ? screen - pageCount : -1;
  char oldId[sizeof(feeds[0].id)] = "";
  if (onDetail) strlcpy(oldId, feeds[oldIndex].id, sizeof(oldId));
  feedCount = 0;
  alerts = doc["a"] | 0;
  JsonArrayConst arr = doc["f"].as<JsonArrayConst>();
  for (JsonObjectConst item : arr) {
    if (feedCount >= MAX_FEEDS) break;
    FeedData &f = feeds[feedCount];
    strlcpy(f.id, item["id"] | "", sizeof(f.id));
    f.checkedAge = item["age"] | -1L;
    cydAsciiFold(item["n"] | "FEED", f.name, sizeof(f.name));  // ASCII for FONT2/4, cut at a character
    strncpy(f.unit, item["u"] | "units", sizeof(f.unit) - 1);
    f.unit[sizeof(f.unit) - 1] = 0;
    f.worst = item["p"] | 0;
    f.lv = parseLevel(item["lv"] | "ok");
    f.ghost = (item["g"] | 0) ? 1 : 0;
    f.stale = (item["st"] | 0) ? 1 : 0;
    // Threshold ticks, whole percents (spec §6 defaults 70/90).
    f.wa = item["wa"] | 70;
    f.ca = item["ca"] | 90;
    strncpy(f.worstDisp, item["pd"] | "", sizeof(f.worstDisp) - 1);
    f.worstDisp[sizeof(f.worstDisp) - 1] = 0;
    strncpy(f.eta, item["eta"] | "", sizeof(f.eta) - 1);
    f.eta[sizeof(f.eta) - 1] = 0;
    JsonArrayConst wins = item["w"].as<JsonArrayConst>();
    int wi = 0;
    for (int i = 0; i < 3; i++) {
      f.w[i] = {{'?', 0, 0, 0}, 0, 1, 0, 0, 0, {0}};
    }
    for (JsonObjectConst w : wins) {
      if (wi >= 3) break;
      strncpy(f.w[wi].k, w["k"] | "?", sizeof(f.w[wi].k) - 1);
      f.w[wi].k[sizeof(f.w[wi].k) - 1] = 0;
      f.w[wi].used = w["u"] | 0;
      f.w[wi].limit = lround(w["l"] | 1.0);  // the server sends the limit unrounded; `| 1` would drop 12.5
      f.w[wi].pct = w["p"] | 0;
      f.w[wi].lv = parseLevel(w["lv"] | "ok");
      f.w[wi].resetMin = w["r"] | -1L;  // absent or null: no reset to show (the phone's isFinite check)
      strncpy(f.w[wi].disp, w["d"] | "", sizeof(f.w[wi].disp) - 1);
      f.w[wi].disp[sizeof(f.w[wi].disp) - 1] = 0;
      wi++;
    }
    // Zero windows means the server has no good reading yet: draw WAITING,
    // never a placeholder 0% that reads as "plenty left".
    f.nWins = wi;
    feedCount++;
  }
  const char *ids[MAX_FEEDS];
  for (int i = 0; i < feedCount; i++) ids[i] = feeds[i].id;
  screen = cydSelectScreen(onDetail, oldId, oldIndex, ids, feedCount);
  haveGood = true;
}

// ---- Web updater ------------------------------------------------------------
// /config stages a server-checked .bin and "arms" it with the board's OTA
// password, which the server turns into an HMAC tag and forgets. The poll
// payload then carries `fw`; this board only installs it if the tag matches
// its own OTA password, the download's SHA-256 matches, and the image passes
// the ESP-IDF checks. The new build must reach the server within
// FW_VERIFY_MS or the bootloader rolls back to the previous one.

void toHex(const uint8_t *in, size_t n, char *out) {
  static const char digits[] = "0123456789abcdef";
  for (size_t i = 0; i < n; i++) {
    out[i * 2] = digits[in[i] >> 4];
    out[i * 2 + 1] = digits[in[i] & 15];
  }
  out[n * 2] = 0;
}

bool isHex64(const char *s) {
  if (!s || strlen(s) != 64) return false;
  for (int i = 0; i < 64; i++) {
    if (!isdigit((unsigned char)s[i]) && !(s[i] >= 'a' && s[i] <= 'f')) return false;
  }
  return true;
}

// Boot: work out what we are running and how the last web update ended.
void fwBootCheck() {
  const esp_partition_t *running = esp_ota_get_running_partition();
  esp_ota_img_states_t state;
  if (running && esp_ota_get_state_partition(running, &state) == ESP_OK &&
      state == ESP_OTA_IMG_PENDING_VERIFY) {
    fwPendingVerify = true;
  }
  uint8_t sha[32];
  if (running && esp_partition_get_sha256(running, sha) == ESP_OK) toHex(sha, 32, fwDigest);

  prefs.begin("quotacfg", false);
  if (prefs.isKey("fwbad")) strlcpy(fwBadSha, prefs.getString("fwbad", "").c_str(), sizeof(fwBadSha));
  if (prefs.isKey("fwpend")) {
    String pend = prefs.getString("fwpend", "");
    if (pend == fwDigest) {
      // Booted into the new build. "ok" waits for the first good poll if the
      // bootloader is still watching it (fwConfirmGood); otherwise it is final.
      if (!fwPendingVerify) {
        strlcpy(fwResult, "ok", sizeof(fwResult));
        prefs.remove("fwpend");
        prefs.remove("fwsha");
      }
    } else {
      // We are back on the old build: the new one never confirmed itself.
      String bad = prefs.getString("fwsha", "");
      strlcpy(fwBadSha, bad.c_str(), sizeof(fwBadSha));
      if (bad.length()) prefs.putString("fwbad", bad);
      strlcpy(fwResult, "rolled-back", sizeof(fwResult));
      prefs.remove("fwpend");
      prefs.remove("fwsha");
    }
  }
  prefs.end();
  Serial.printf("fw %s digest=%.12s%s\n", FW_VERSION, fwDigest, fwPendingVerify ? " (pending verify)" : "");
}

void fwConfirmGood() {
  if (!fwPendingVerify) return;
  fwPendingVerify = false;
  esp_ota_mark_app_valid_cancel_rollback();
  prefs.begin("quotacfg", false);
  if (prefs.isKey("fwpend") && prefs.getString("fwpend", "") == fwDigest) {
    strlcpy(fwResult, "ok", sizeof(fwResult));
    prefs.remove("fwpend");
    prefs.remove("fwsha");
    prefs.remove("fwbad");
  }
  prefs.end();
  Serial.println("fw: new build confirmed, rollback cancelled");
}

// A build that cannot reach the server is rolled back, unless someone is in
// the middle of the setup portal fixing the Wi-Fi.
void fwRollbackDeadline() {
  if (!fwPendingVerify || millis() < FW_VERIFY_MS) return;
  if (portalMode && WiFi.softAPgetStationNum() > 0) return;
  Serial.println("fw: no good poll since the update; rolling back");
  esp_ota_mark_app_invalid_rollback_and_reboot();
  fwPendingVerify = false;  // only reached if there is nothing to roll back to
}

void fwParseOffer(JsonDocument &doc) {
  fwOffer.pending = false;
  JsonObject fw = doc["fw"].as<JsonObject>();
  if (fw.isNull()) return;
  const char *s = fw["s"] | "";
  const char *d = fw["d"] | "";
  const char *t = fw["t"] | "";
  const char *v = fw["v"] | "";
  uint32_t n = fw["n"] | 0;
  if (!isHex64(s) || !isHex64(d) || !isHex64(t) || n == 0) return;
  if (!strcmp(d, fwDigest)) return;  // already running it
  if (!strcmp(s, fwBadSha)) return;  // it booted once and rolled back
  if (!strcmp(s, fwFailedSha) && millis() - fwFailedAt < FW_RETRY_MS) return;
  strlcpy(fwOffer.sha, s, sizeof(fwOffer.sha));
  strlcpy(fwOffer.digest, d, sizeof(fwOffer.digest));
  strlcpy(fwOffer.tag, t, sizeof(fwOffer.tag));
  strlcpy(fwOffer.ver, v, sizeof(fwOffer.ver));
  fwOffer.size = n;
  fwOffer.pending = true;
}

bool fwTagOk() {
  char msg[160];
  snprintf(msg, sizeof(msg), "usage-monitor-fw|%s|%lu", fwOffer.sha, (unsigned long)fwOffer.size);
  uint8_t mac[32];
  if (mbedtls_md_hmac(mbedtls_md_info_from_type(MBEDTLS_MD_SHA256), (const uint8_t *)cfgOtaPass,
                      strlen(cfgOtaPass), (const uint8_t *)msg, strlen(msg), mac) != 0) {
    return false;
  }
  char hex[65];
  toHex(mac, 32, hex);
  uint8_t diff = 0;  // constant time
  for (int i = 0; i < 64; i++) diff |= (uint8_t)(hex[i] ^ fwOffer.tag[i]);
  return diff == 0;
}

void fwDrawStart() {
  tft.fillScreen(COL_BG);
  drawHeader(tft, "--:--:--");
  tft.setTextDatum(MC_DATUM);
  tft.setTextColor(COL_GREEN, COL_BG);
  tft.drawString("UPDATING", scrW / 2, scrH / 2 - 52, 4);
  tft.setTextColor(COL_DIM, COL_BG);
  char line[48];
  snprintf(line, sizeof(line), "firmware v%s", fwOffer.ver[0] ? fwOffer.ver : "?");
  tft.drawString(line, scrW / 2, scrH / 2 - 22, 2);
  tft.drawRect(scrW / 2 - 100, scrH / 2, 200, 14, COL_LINE);
  tft.drawString("keep the board powered", scrW / 2, scrH / 2 + 35, 2);
}

void fwDrawProgress(uint32_t got, uint32_t total) {
  int fill = total ? (int)((uint64_t)got * 196 / total) : 0;
  tft.fillRect(scrW / 2 - 98, scrH / 2 + 2, fill, 10, COL_GREEN);
}

// Download, hash and flash. Returns an "err:..." code, or restarts on success.
const char *fwDownload(NetworkClient &client, bool tls) {
  static char err[24];
  // The image sits next to the device endpoint: /api/device -> /api/firmware/image.
  String path = cfgPath;
  int slash = path.lastIndexOf('/');
  path = (slash >= 0 ? path.substring(0, slash) : String("")) + "/firmware/image";

  HTTPClient http;
  http.setConnectTimeout(5000);
  http.setTimeout(15000);
  if (!http.begin(client, cfgHost, cfgPort, path, tls)) return "err:http 0";
  if (cfgToken[0]) http.addHeader("X-Quota-Token", cfgToken);
  int code = http.GET();
  if (code != 200) {
    http.end();
    snprintf(err, sizeof(err), "err:http %d", code);
    return err;
  }
  if (http.getSize() != (int)fwOffer.size) {
    http.end();
    return "err:size";
  }
  if (!Update.begin(fwOffer.size, U_FLASH)) {
    http.end();
    return "err:begin";
  }
  fwDrawStart();

  mbedtls_md_context_t md;
  mbedtls_md_init(&md);
  mbedtls_md_setup(&md, mbedtls_md_info_from_type(MBEDTLS_MD_SHA256), 0);
  mbedtls_md_starts(&md);

  NetworkClient &stream = http.getStream();
  static uint8_t buf[2048];
  uint32_t got = 0;
  uint32_t lastData = millis();
  int lastFill = -1;
  const char *fail = nullptr;
  while (got < fwOffer.size) {
    size_t avail = stream.available();
    if (!avail) {
      if (!stream.connected() || millis() - lastData > 15000) break;
      delay(2);
      continue;
    }
    size_t want = min(min(avail, sizeof(buf)), (size_t)(fwOffer.size - got));
    int n = stream.read(buf, want);
    if (n <= 0) continue;
    mbedtls_md_update(&md, buf, n);
    if (Update.write(buf, n) != (size_t)n) {
      fail = "err:write";
      break;
    }
    got += n;
    lastData = millis();
    int fill = (int)((uint64_t)got * 100 / fwOffer.size);
    if (fill != lastFill) {
      lastFill = fill;
      fwDrawProgress(got, fwOffer.size);
    }
  }
  http.end();
  uint8_t sha[32];
  mbedtls_md_finish(&md, sha);
  mbedtls_md_free(&md);
  char hex[65];
  toHex(sha, 32, hex);

  if (!fail && got < fwOffer.size) fail = "err:short";
  if (!fail && strcmp(hex, fwOffer.sha)) fail = "err:sha";
  if (fail) {
    Update.abort();
    return fail;
  }
  // end(true) has ESP-IDF verify the whole image before it becomes bootable.
  if (!Update.end(true)) return "err:verify";

  prefs.begin("quotacfg", false);
  prefs.putString("fwpend", fwOffer.digest);
  prefs.putString("fwsha", fwOffer.sha);
  prefs.end();
  tft.setTextDatum(MC_DATUM);
  tft.setTextColor(COL_DIM, COL_BG);
  tft.fillRect(0, scrH / 2 + 25, scrW, 20, COL_BG);
  tft.drawString("installed - restarting", scrW / 2, scrH / 2 + 35, 2);
  Serial.printf("web update: installed v%s, restarting\n", fwOffer.ver);
  delay(600);
  ESP.restart();
  return nullptr;
}

void runWebUpdate() {
  fwOffer.pending = false;
  const char *fail = nullptr;
  const esp_partition_t *next = esp_ota_get_next_update_partition(nullptr);
  if (!cfgOtaPass[0]) {
    fail = "err:no-ota-password";
  } else if (!fwTagOk()) {
    fail = "err:auth";
  } else if (!next || fwOffer.size > next->size) {
    fail = "err:too-big";
  } else {
    Serial.printf("web update: v%s, %lu bytes\n", fwOffer.ver, (unsigned long)fwOffer.size);
    otaActive = true;  // keeps ArduinoOTA and repaints out of the way
    dropSprite();      // TLS + flash buffers need the heap
    if (cfgTls) {
      NetworkClientSecure client;
#ifdef QUOTA_TLS_CA
      client.setCACert(QUOTA_TLS_CA);
#else
      client.setInsecure();
#endif
      fail = fwDownload(client, true);
    } else {
      NetworkClient client;
      fail = fwDownload(client, false);
    }
    otaActive = false;
  }
  if (!fail) return;
  strlcpy(fwResult, fail, sizeof(fwResult));
  strlcpy(fwFailedSha, fwOffer.sha, sizeof(fwFailedSha));
  fwFailedAt = millis();
  Serial.printf("web update refused/failed: %s\n", fail);
  makeSprite();
  lastFrameSig = "";  // full repaint on the next poll
  repaint();
}

// `e` is stamped while the server builds the response, so it lands just before the headers do: pair it
// with the moment GET() returned (headers in), not the start of the request, which also carries DNS, TCP
// and TLS setup. Every base is low by that poll's return trip, so the largest of the last five is the
// closest (ServerClockWindow, host-tested); fetchWith clears the window on relink.
void noteServerClock(int64_t epochMs, int64_t getEndMs) { srvBaseMs = clockWindow.add(epochMs - getEndMs); }

bool fetchWith(NetworkClient &client, bool tls) {
  String url = String(tls ? "https://" : "http://") + cfgHost + ":" + cfgPort + cfgPath;
  HTTPClient http;
  http.setConnectTimeout(5000);
  http.setTimeout(8000);
  if (!http.begin(client, cfgHost, cfgPort, cfgPath, tls)) {
    lastHttp = 0;
    Serial.printf("http begin failed %s\n", url.c_str());
    return false;
  }
  if (cfgToken[0]) {
    http.addHeader("X-Quota-Token", cfgToken);  // matches DEVICE_TOKEN (or QUOTA_TOKEN) on the server
  }
  // What we run, for the /config updater panel (and so it skips offering us
  // the build we already have).
  http.addHeader("X-Fw-Id", otaHost);
  http.addHeader("X-Fw-Version", FW_VERSION);
  if (fwDigest[0]) http.addHeader("X-Fw-Digest", fwDigest);
  if (fwResult[0]) http.addHeader("X-Fw-Result", fwResult);
  // We keep `e`/`do` out of the frame signature (below), so ask the server for them; older builds never
  // send this header and never get the per-poll fields.
  http.addHeader("X-Screen-Clock", "1");
  lastHttp = http.GET();
  const int64_t getEndMs = esp_timer_get_time() / 1000;
  Serial.printf("GET %s -> %d\n", url.c_str(), lastHttp);
  if (lastHttp != 200) {
    http.end();
    return false;
  }
  fwResult[0] = 0;  // delivered; the server keeps it for the panel
  // A runaway body would need several live copies on ~300KB of heap — skip the
  // frame instead of reading it. (-1 = chunked/no Content-Length; those pass.)
  int bodySize = http.getSize();
  if (bodySize > MAX_PAYLOAD_BYTES) {
    Serial.printf("payload too large: %d bytes\n", bodySize);
    lastHttp = -98;
    http.end();
    return false;
  }
  String payload = http.getString();
  http.end();

  JsonDocument doc;
  if (deserializeJson(doc, payload)) {
    lastHttp = -99;
    return false;
  }
  // A good frame from the server: a fresh update has proven itself.
  fwConfirmGood();
  fwParseOffer(doc);
  doc.remove("fw");  // never part of the redraw signature

  pollMs = doc["i"] | 8000;
  pollMs = constrain((int)pollMs, 5000, 10000);

  const uint64_t clockNow = esp_timer_get_time() / 1000;
  displayClock.sync(doc["t"] | "--:--:--", clockNow);
  {
    const char *t = doc["t"] | "";
    if (strlen(t) >= 5 && t[2] == ':') {
      memcpy(lastGoodHhmm, t, 5);
      lastGoodHhmm[5] = 0;
    }
  }
  displayClock.format(clockStr, sizeof(clockStr), clockNow);
  // hdr stays in the signature so a config-page rebrand triggers a redraw.
  cydAsciiFold(doc["hdr"] | "USAGE MONITOR", hdrTitle, sizeof(hdrTitle));  // ASCII, cut at a character
  // dim/demo/o stay in the signature (only `t`, `e` and `do` are stripped), so a flip repaints.
  quietHours = (doc["dim"] | 0) != 0;
  demoMode = (doc["demo"] | 0) != 0;
  applyOrientation((doc["o"] | 0) != 0);
  // `th` rides in the signature too: a theme change alters it and forces the
  // full repaint below, so the new palette lands on the very next poll.
  applyThemeWire(doc["th"] | "");
  applyBacklight();
  // The server clock and the showreel origin drive timing, not the picture: they leave the signature with
  // `t`, so polls inside one 8 s demo step (identical `f`) compare equal and skip the re-parse and repaint.
  const bool wasDown = !linkUp;
  // Relink: start the clock window over, so a base from before the outage cannot outvote the new link.
  if (wasDown) {
    clockWindow.clear();
    srvBaseMs = 0;  // unsynced until this link sends an `e`
  }
  const int64_t epochMs = doc["e"] | (int64_t)0;
  if (epochMs > 0) noteServerClock(epochMs, getEndMs);
  const int64_t origin = doc["do"] | (int64_t)0;
  demoOriginMs = origin > 0 ? origin : 0;
  doc.remove("t");
  doc.remove("e");
  doc.remove("do");
  String sig;
  serializeJson(doc, sig);

  linkUp = true;

  const bool sameSig = sig == lastFrameSig;
  const bool sameFrame = sameSig && !wasDown;
  // One line per poll, so a serial log proves two polls in one demo step share a signature
  // ("relink": same signature, repainted because the link just came back).
  Serial.printf("frame %s (sig %u bytes)\n", sameFrame ? "same" : sameSig ? "relink" : "changed", (unsigned)sig.length());
  if (sameFrame) {
    makeSprite();
    if (!displayAsleep()) paintClock();
    applyStatusLed();
    return true;
  }
  lastFrameSig = sig;
  parseFeeds(doc);
  makeSprite();
  if (!displayAsleep()) renderCurrent();
  applyStatusLed();
  return true;
}

bool fetchDevice() {
  // The full-frame sprite is freed around the poll on purpose: TLS alone wants
  // ~45KB of heap, and even plain HTTP needs room for the TCP buffers.
  dropSprite();
  if (cfgTls) {
    NetworkClientSecure client;
#ifdef QUOTA_TLS_CA
    client.setCACert(QUOTA_TLS_CA);  // pin the server's root CA (PEM)
#else
    // Encrypts the link but skips server identity checks — fine for hobby use,
    // but pin QUOTA_TLS_CA if you can. (ESP32 core has no fingerprint pinning.)
    client.setInsecure();
#endif
    return fetchWith(client, true);
  }
  NetworkClient client;
  return fetchWith(client, false);
}

// Roster, each detail page, home. One feed stays pinned to its page, so the press does nothing. With the
// link lost the pages still turn, muted (cold start has no pages to turn).
void nextScreen() {
  const int next = cydNextScreen(screen, feedCount);
  if (next == screen) return;
  screen = next;
  repaint();
}

void handleTouch(uint32_t now) {
  if (uint32_t(now - lastTouchMs) < 20) return;
  lastTouchMs = now;
  // IRQ gates pressure reads; checking pressure rejects spurious edges.
  bool pressed = digitalRead(TOUCH_IRQ_PIN) == LOW && touchPanel.touched();
  if (!touchPress.update(pressed, now)) return;
  if (digitalRead(0) == LOW || resetCountdown) return;
  if (displayAsleep()) {
    startWake();
    Serial.println("touch: wake");
    return;
  }
  if (!haveGood) return;
  manualHoldUntil = now + MANUAL_HOLD_MS;
  lastCycleMs = now;
  nextScreen();
  Serial.printf("touch: screen=%d\n", screen);
}

void setup() {
  Serial.begin(115200);
  pinMode(0, INPUT_PULLUP);
  pinMode(TFT_BL, OUTPUT);
  digitalWrite(TFT_BL, TFT_BACKLIGHT_ON);
  // RGB LED is active-low on this family; hold it off so it doesn't strobe the 3V3 rail.
  pinMode(LED_R_PIN, OUTPUT);
  pinMode(LED_G_PIN, OUTPUT);
  pinMode(LED_B_PIN, OUTPUT);
#if LED_ACTIVE_LOW
  digitalWrite(LED_R_PIN, HIGH);
  digitalWrite(LED_G_PIN, HIGH);
  digitalWrite(LED_B_PIN, HIGH);
#else
  digitalWrite(LED_R_PIN, LOW);
  digitalWrite(LED_G_PIN, LOW);
  digitalWrite(LED_B_PIN, LOW);
#endif

#if STATUS_LED
  // PWM the LED channels so the blend ratios above are possible at all.
  attachPwm(LED_R_PIN);
  attachPwm(LED_G_PIN);
  attachPwm(LED_B_PIN);
  clearStatusLed();  // stays dark until the first successful poll
#endif

  delay(100);
  tft.init();
  tft.setRotation(SCREEN_ROT);
  // USB-C / 2-USB CYD panels are inverted and washed-out without this gamma kick.
  tft.writecommand(0x26);
  tft.writedata(2);
  delay(120);
  tft.writecommand(0x26);
  tft.writedata(1);

  // tft.init() drives TFT_BL as plain GPIO; retake it for PWM afterwards so
  // ambient dimming and quiet hours can fade the backlight.
  attachPwm(TFT_BL);
  applyBacklight(true);

  pinMode(TOUCH_IRQ_PIN, INPUT);
  touchSpi.begin(25, 39, 32, 33);
  touchPanel.begin(touchSpi);
  Serial.println("touch: input initialized");

  // Stable MAC-derived suffix shared by the setup AP and the OTA hostname.
  uint16_t suffix = (uint16_t)(ESP.getEfuseMac() >> 32);
  snprintf(apName, sizeof(apName), "USAGE-MONITOR-%04X", suffix);
  snprintf(otaHost, sizeof(otaHost), "usage-monitor-%04x", suffix);

  loadConfig();
  Serial.println(FW_MARKER);
  fwBootCheck();

  // "your-ssid" is the secrets.example.h placeholder — treat it as unset.
  bool unprovisioned = !cfgSsid[0] || !strcmp(cfgSsid, "your-ssid");
  if (forcePortal || unprovisioned) {
    startPortal(forcePortal ? "(after factory reset)" : "", false);
    return;  // loop() services the portal; a save reboots us into station mode
  }

  WiFi.mode(WIFI_STA);
  WiFi.setSleep(WIFI_PS_NONE);
  bool joined = false;
  for (int attempt = 1; attempt <= 3 && !joined; attempt++) {
    tft.fillScreen(COL_BG);
    drawHeader(tft, "--:--:--");
    tft.setTextDatum(MC_DATUM);
    tft.setTextColor(COL_DIM, COL_BG);
    char note[48];
    snprintf(note, sizeof(note), "joining %s (%d/3)", cfgSsid, attempt);
    tft.drawString(note, 120, 160, 2);
    WiFi.begin(cfgSsid, cfgPass);
    uint32_t start = millis();
    while (WiFi.status() != WL_CONNECTED && millis() - start < 20000) {
      delay(250);
    }
    joined = WiFi.status() == WL_CONNECTED;
    if (!joined) WiFi.disconnect(true);
  }

  if (!joined) {
    // Bad password, renamed network, moved house — reopen the portal instead
    // of sulking on a LINK DOWN screen forever.
    startPortal("wifi join failed", true);
    return;
  }

  Serial.printf("wifi %s -> %s:%u\n", WiFi.localIP().toString().c_str(), cfgHost, (unsigned)cfgPort);
  setupOta();
  delay(400);
  if (!fetchDevice()) showHttpDown();
  lastPoll = millis();
  lastCycleMs = millis();
}

void loop() {
  uint32_t nowMs = millis();
  fwRollbackDeadline();
  backlightTick();  // advances a running fade or tier ramp; a no-op once it lands

  if (portalMode) {
    portalDns.processNextRequest();
    portalServer.handleClient();
    if (portalRetry) {
      if (portalTrying) {
        if (WiFi.status() == WL_CONNECTED) {
          Serial.println("portal: saved network is back, rebooting into station mode");
          ESP.restart();
        }
        if (nowMs - portalTryStart >= PORTAL_TRY_MS) {
          WiFi.disconnect(false);  // STA half only; the setup AP stays up
          portalTrying = false;
          portalRetryAt = nowMs + PORTAL_RETRY_MS;
        }
      } else if ((int32_t)(nowMs - portalRetryAt) >= 0) {
        // Never yank the radio while someone is filling in the form.
        if (WiFi.softAPgetStationNum() == 0) {
          WiFi.begin(cfgSsid, cfgPass);
          portalTrying = true;
          portalTryStart = nowMs;
        } else {
          portalRetryAt = nowMs + PORTAL_RETRY_MS;
        }
      }
    }
    // Only the factory-reset hold works here (with the same countdown), so a
    // portal wedged by bad state can always be wiped.
    int b = digitalRead(0);
    if (b == LOW) {
      if (lastBoot == HIGH) {
        bootDownMs = nowMs;
        resetSecsShown = -1;
      } else if (nowMs - bootDownMs >= RESET_WARN_MS) {
        int secs = (int)(RESET_HOLD_MS - (nowMs - bootDownMs) + 999) / 1000;
        if (secs != resetSecsShown) {
          resetSecsShown = secs;
          drawResetCountdown(secs);
        }
        if (nowMs - bootDownMs >= RESET_HOLD_MS) factoryReset();
      }
    } else {
      if (lastBoot == LOW && resetSecsShown >= 0) drawPortalScreen();
      resetSecsShown = -1;
    }
    lastBoot = b;
    return;
  }

  if (otaActive) {
    // An OTA transfer owns the loop: no polling, no repaints, just the stream.
    ArduinoOTA.handle();
    return;
  }
  if (otaReady) ArduinoOTA.handle();

  handleTouch(millis());

  // BOOT button: short press = next screen (all local, instant),
  // long press (>= 900ms) = toggle auto-rotate,
  // very long hold (10s, countdown from 3s) = factory reset into the portal.
  int boot = digitalRead(0);
  if (boot == LOW) {
    if (lastBoot == HIGH) {
      bootDownMs = nowMs;  // falling edge: restart settle window, swallows bounce
      longFired = false;
      longWasToggle = false;
      if (displayAsleep()) {
        // Quiet hours: the press only wakes the panel (dim, 30s) — no navigation.
        longFired = true;
        startWake();
      }
    } else if (!longFired && nowMs - bootDownMs >= LONG_PRESS_MS) {
      autoCycle = !autoCycle;
      longFired = true;
      longWasToggle = true;
      lastCycleMs = nowMs;
      repaint();
    }
    if (nowMs - bootDownMs >= RESET_WARN_MS) {
      if (!resetCountdown) {
        resetCountdown = true;
        resetSecsShown = -1;
        if (longWasToggle) autoCycle = !autoCycle;  // undo the 900ms toggle
      }
      int secs = (int)(RESET_HOLD_MS - (nowMs - bootDownMs) + 999) / 1000;
      if (secs != resetSecsShown) {
        resetSecsShown = secs;
        drawResetCountdown(secs);
      }
      if (nowMs - bootDownMs >= RESET_HOLD_MS) factoryReset();
    }
  } else {
    if (lastBoot == LOW) {
      if (resetCountdown) {
        resetCountdown = false;  // released mid-countdown: cancel, repaint
        repaint();
      } else if (!longFired && nowMs - bootDownMs >= 60) {
        nextScreen();
        // A manual flip parks auto-rotate for a while so the screen doesn't jump away.
        manualHoldUntil = nowMs + MANUAL_HOLD_MS;
        lastCycleMs = nowMs;
      }
    }
  }
  lastBoot = boot;

  // Auto-rotate only on a live link (a link-lost frame is pushed once), never for a single pinned feed, and
  // never in quiet hours (a wake is a static render).
  if (autoCycle && linkUp && !quietHours && cydRosterShown(feedCount) && feedCount > 0 && (int32_t)(nowMs - manualHoldUntil) >= 0 &&
      nowMs - lastCycleMs >= CYCLE_MS) {
    lastCycleMs = nowMs;
    nextScreen();
  }

  // Advance independently of the 5-10 second usage poll. A 64-bit timer avoids
  // millis() rollover. paintClock skips unchanged seconds and never redraws rows.
  const uint64_t clockNow = esp_timer_get_time() / 1000;
  if (clockNow - clockTickMs >= 50) {
    clockTickMs = clockNow;
    displayClock.format(clockStr, sizeof(clockStr), clockNow);
    // The clock keeps ticking (in `dim`) on a link-lost frame; before the first sync it stays --:--:--.
    if (!displayAsleep() && !resetCountdown) paintClock();
  }

  // Quiet-hours wake window expiring (or quiet hours ending) puts the backlight back out. millis(), not nowMs:
  // a wake started earlier in this pass has a start after nowMs.
  if (wakeActive && (!quietHours || cydWakeOver(millis(), wakeStartMs))) wakeActive = false;
  bool asleep = displayAsleep();
  if (asleep != wasAsleep) {
    wasAsleep = asleep;
    applyBacklight();
  }

#if AUTO_DIM
  if (nowMs - lastLdrMs >= 2000) {
    lastLdrMs = nowMs;
    int raw = analogRead(LDR_PIN);
    ldrAvg = ldrAvg < 0 ? raw : (ldrAvg * 7 + raw) / 8;  // smooth over ~8 samples
    int bright = LDR_LOW_IS_BRIGHT ? 4095 - ldrAvg : ldrAvg;
    uint8_t prev = blTier;
    updateBlTier(bright);
    if (blTier != prev) {
      Serial.printf("ldr raw=%d bright=%d tier=%u\n", raw, bright, blTier);
      applyBacklight();
    }
  }
#endif

  if (nowMs - lastPoll >= pollMs) {
    lastPoll = nowMs;
    if (WiFi.status() != WL_CONNECTED) {
      WiFi.reconnect();
      showLinkDown("wifi dropped");
    } else if (!fetchDevice()) {
      showHttpDown();
    } else if (fwOffer.pending && !resetCountdown) {
      runWebUpdate();
    }
  }
}
