#include <Arduino.h>
#include <esp_timer.h>
#include "display_clock.h"
#include "touch_navigation.h"
#include "cyd_layout.h"  // §3 layout arithmetic (and segments.h), host-tested
#include "cyd_motion.h"  // §4 tween and dirty ranges, §5 LED waveforms, gamma and PWM, host-tested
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
#define FW_VERSION "0.5.0"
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
// §5: 12-bit at 19,531 Hz. Channels 0/1 (backlight, red) share LEDC timer 0 and 2/3 (green, blue) share
// timer 1, so a channel that refuses the rate moves its whole pair to 19,000 Hz.
uint8_t pwmChannel(uint8_t pin) {
  return pin == TFT_BL ? 0 : pin == LED_R_PIN ? 1 : pin == LED_G_PIN ? 2 : 3;
}
int pwmPinOf(uint8_t channel) {
  return channel == 0 ? TFT_BL : channel == 1 ? LED_R_PIN : channel == 2 ? LED_G_PIN : LED_B_PIN;
}
uint32_t pwmPairHz[2] = {CYD_PWM_HZ, CYD_PWM_HZ};  // per timer pair
uint32_t pwmGotHz[4] = {0, 0, 0, 0};               // what each attached channel runs at (0 = not attached)

// One channel at hz: the real frequency, or 0 if the driver refused it.
uint32_t pwmSetup(uint8_t pin, uint32_t hz) {
#if ESP_ARDUINO_VERSION_MAJOR >= 3
  // UNVERIFIED: PlatformIO ships Arduino core 2 for this board, so this branch is never compiled here.
  // ledcAttachChannel keeps the fixed channel (and so the timer pairing above); plain ledcAttach would pick one.
  // Success is judged by the calls' own returns: core 3's ledcReadFreq reads 0 while the duty is 0 (as it is
  // straight after attach), so it would report every attach as a failure.
  if (pwmGotHz[pwmChannel(pin)]) return ledcChangeFrequency(pin, hz, CYD_PWM_BITS);  // the new Hz, 0 on failure
  return ledcAttachChannel(pin, hz, CYD_PWM_BITS, pwmChannel(pin)) ? hz : 0;
#else
  const uint8_t channel = pwmChannel(pin);
  const uint32_t got = ledcSetup(channel, hz, CYD_PWM_BITS);  // the real frequency, 0 on failure
  if (got) ledcAttachPin(pin, channel);
  return got;
#endif
}

void attachPwm(uint8_t pin) {
  const uint8_t channel = pwmChannel(pin);
  const uint8_t pair = channel / 2;
  const uint8_t partner = channel ^ 1;
  uint32_t got = pwmSetup(pin, pwmPairHz[pair]);
  // The partner is either not attached yet or running at the pair's rate (a refusal would already have
  // moved the pair), so only this channel's result can call for the fallback.
  const uint32_t want = cydPwmPairHz(got, CYD_PWM_HZ);
  if (!got && pwmPairHz[pair] != want) {
    // Refused: both channels of the pair go to the fallback (the partner too, if it is already attached).
    pwmPairHz[pair] = want;
    got = pwmSetup(pin, want);
    if (pwmGotHz[partner]) pwmGotHz[partner] = pwmSetup(pwmPinOf(partner), want);
    Serial.printf("pwm: ch%u refused %u Hz; pair %u falls back to %u Hz\n", channel, (unsigned)CYD_PWM_HZ, pair,
                  (unsigned)want);
  }
  pwmGotHz[channel] = got;
  Serial.printf("pwm: pin %u ch%u %u-bit at %u Hz%s\n", pin, channel, CYD_PWM_BITS, (unsigned)got, got ? "" : " (FAILED)");
  // The pair's final state, both pins (a fallback above may have moved the partner too; 0 = not attached yet).
  const uint8_t lo = pair * 2;
  Serial.printf("pwm: pair %u final: pin %d ch%u %u Hz, pin %d ch%u %u Hz\n", pair, pwmPinOf(lo), lo,
                (unsigned)pwmGotHz[lo], pwmPinOf(lo + 1), lo + 1, (unsigned)pwmGotHz[lo + 1]);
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
bool pushedValid = false;  // the panel shows the sprite's last full render (§4 tween engine)
bool sprFrame = false;     // the sprite holds that frame (a new sprite is blank until rendered into)
// The panel shows the current page as last rendered, sprite or direct (Fable carry-forward 6). Every draw
// straight over the panel clears it (panelDirty); every full render sets it. A sprite drop leaves it alone:
// the panel keeps its pixels while the sprite is freed around a poll.
bool panelCurrent = false;
void panelDirty() {
  pushedValid = false;
  panelCurrent = false;
}
void animFinish(bool push);
void animCancel(bool push);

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
// A manual flip parks auto-rotate for MANUAL_HOLD_MS: a flag plus its start, read by elapsed time
// (cydHoldActive), never a deadline compared against millis() (Day 6 carry-forward 1).
bool manualHold = false;
uint32_t manualHoldStart = 0;
// §4 rule 3: a poll that came due while a tween ran, and when.
bool pollDue = false;
uint32_t pollDueMs = 0;
// §4 demo clock (Day 8): in the showreel, polls land at do + 8000k + 150 on the server clock (cydDemoNextPoll).
bool demoPollArmed = false;
uint32_t demoPollAtMs = 0;   // the next grid poll, in millis()
int64_t demoLastSlot = 0;    // the last slot scheduled (server ms), so a clock wobble never repeats a slot
int64_t lastPayloadE = 0;    // the last payload's `e`: it picks the showreel step whose tween starts at +1000
// Buffer rule 7 (Day 8): the showreel pins the first feed's detail page for story t 4-44 s. A manual hold that
// overlaps a pass's window (a tap or BOOT inside it, or a hold still running as it opens) parks that pass's pin,
// keyed to (origin, pass) (cydPinParkTap); the next unparked pass pins again. Exit at 44 s enters the roster.
bool pinActive = false;
CydPinPark pinPark = cydPinParkNone();
// §4 self-test (Day 8): armed for the boot poll only; its first page renders as a page-entry charge.
bool bootSelfTest = false;
// An OTA failure line (Fable carry-forward 5): drawn once, cleared by the loop after OTA_FAIL_SHOW_MS.
#define OTA_FAIL_SHOW_MS 3000
bool otaFailShown = false;
uint32_t otaFailAt = 0;

// Server epoch ms now (valid once srvBaseMs is set), and whether the showreel's clock can be used: a live
// link, a synced clock and a showreel origin.
int64_t serverNowMs() { return (int64_t)(esp_timer_get_time() / 1000) + srvBaseMs; }
bool demoClock() { return linkUp && demoOriginMs > 0 && srvBaseMs != 0; }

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
  pushedValid = false;  // a new sprite starts blank: the next tween frame must be a full render
  sprFrame = false;     // (fetchDevice restores pushedValid when the panel kept its frame across the poll)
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
  animFinish(true);  // rule 2 (a no-op inside a poll: fetchDevice has already finished the tween)
  landscape = land;
  dropSprite();
  tft.setRotation(land ? (SCREEN_ROT == 2 ? 3 : 1) : SCREEN_ROT);
  scrW = land ? SCR_H : SCR_W;
  scrH = land ? SCR_W : SCR_H;
  tft.fillScreen(COL_BG);
  panelDirty();  // a blank panel: the next render is a full one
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

// Per-die gains on the linear duty (§5), for packages whose dies differ in strength. Override in secrets.h.
#ifndef LED_GAIN_R
#define LED_GAIN_R 1.0f
#endif
#ifndef LED_GAIN_G
#define LED_GAIN_G 1.0f
#endif
#ifndef LED_GAIN_B
#define LED_GAIN_B 1.0f
#endif

// §5 ledDuty: a linear 12-bit duty to the pin; the stock LED is common-anode, so the pin gets 4095 - duty12.
void ledDuty(uint8_t pin, uint16_t duty12) { writePwm(pin, cydLedPinDuty(duty12, LED_ACTIVE_LOW)); }

// ---- ledTick (§5 writer) -------------------------------------------------------
// One periodic esp_timer (20 ms) owns every ledcWrite once setup() starts it: the backlight ramp and the RGB
// waveforms, on every path (usage, portal, OTA, joining, boot, factory reset). The loop only publishes
// targets. The swap is a portMUX critical section around a small struct copy (not a double buffer): the
// loop writes ledPub under ledMux, ledTick copies it out under ledMux, and the copy is ~32 bytes.
struct LedTargets {
  uint8_t blLevel;      // backlight target, level8
  uint32_t blRampMs;    // how long the ramp to a new target takes
  uint32_t blSnapSeq;   // bumped to jump straight to blLevel (boot)
  uint8_t mode;         // CYD_LED_*
  uint8_t glowR, glowG, glowB;  // the theme's `glow` role
  bool demo, quiet;
  int64_t srvBaseMs;    // server epoch ms = esp_timer ms + this (0 until synced: phase from boot)
  uint32_t blinkCount;  // bumped once per up-crossing; ledTick folds bumps that meet a running blink into it
};
portMUX_TYPE ledMux = portMUX_INITIALIZER_UNLOCKED;
LedTargets ledPub = {};   // shared: written by the loop, read by ledTick, both under ledMux
LedTargets ledWant = {};  // the loop's working copy
esp_timer_handle_t ledTimer = nullptr;

// ledTick's own state: touched only inside the timer callback.
CydRamp tkRamp = {0, 0, 0, 0};
uint32_t tkSnapSeq = 0;
int32_t tkBlWritten = -1;
uint8_t tkMode = 0xFF;
uint32_t tkModeStart = 0;
CydBlink tkBlink = {0, 0, false};  // coalescing: a running blink absorbs new crossings (cydBlinkStep)
int32_t tkLedWritten[3] = {-1, -1, -1};

void ledPublish() {
  portENTER_CRITICAL(&ledMux);
  ledPub = ledWant;
  portEXIT_CRITICAL(&ledMux);
}

void ledTick(void *) {
  LedTargets t;
  portENTER_CRITICAL(&ledMux);
  t = ledPub;
  portEXIT_CRITICAL(&ledMux);
  const int64_t nowMs64 = esp_timer_get_time() / 1000;
  const uint32_t now = (uint32_t)nowMs64;  // the same clock as millis()
  // Backlight: a straight-line ramp, now advanced every 20 ms whatever the loop is doing.
  if (t.blSnapSeq != tkSnapSeq) {
    tkSnapSeq = t.blSnapSeq;
    tkRamp = {t.blLevel, t.blLevel, now, 0};
  } else {
    cydRampTo(tkRamp, t.blLevel, now, t.blRampMs);  // the same target leaves a running ramp alone
  }
  const uint8_t bl = cydRampAt(tkRamp, now);
  cydRampSettle(tkRamp, now);
  if (bl != tkBlWritten) {
    tkBlWritten = bl;
    const uint16_t duty = cydBacklightDuty12(bl);
#if TFT_BACKLIGHT_ON == LOW
    writePwm(TFT_BL, CYD_PWM_MAX - duty);  // boards that sink the backlight invert the duty
#else
    writePwm(TFT_BL, duty);
#endif
  }
#if STATUS_LED
  if (t.mode != tkMode) {
    tkMode = t.mode;
    tkModeStart = now;
  }
  // Crossings that land before one tick, or while a blink runs, are one blink; a running blink never restarts.
  const int32_t blinkMs = cydBlinkStep(tkBlink, t.blinkCount, now);
  const CydLedIn in = {t.mode, t.glowR, t.glowG, t.glowB, t.demo, t.quiet};
  const CydRgb16 c = cydLedLevels(in, nowMs64 + t.srvBaseMs, now - tkModeStart, blinkMs);
  const uint16_t duty[3] = {cydApplyGain(cydGamma12(c.r), LED_GAIN_R), cydApplyGain(cydGamma12(c.g), LED_GAIN_G),
                            cydApplyGain(cydGamma12(c.b), LED_GAIN_B)};
  const uint8_t pins[3] = {LED_R_PIN, LED_G_PIN, LED_B_PIN};
  for (int k = 0; k < 3; k++) {
    if (duty[k] == tkLedWritten[k]) continue;
    tkLedWritten[k] = duty[k];
    ledDuty(pins[k], duty[k]);
  }
#endif
}

void ledTimerStart() {
  esp_timer_create_args_t args = {};
  args.callback = ledTick;
  args.arg = nullptr;
  args.dispatch_method = ESP_TIMER_TASK;  // the esp_timer task, not an ISR: ledcWrite and floats are fine
  args.name = "ledTick";
  if (esp_timer_create(&args, &ledTimer) != ESP_OK || esp_timer_start_periodic(ledTimer, 20000) != ESP_OK) {
    Serial.println("ledTick: esp_timer failed; LED and backlight frozen");
    return;
  }
  Serial.println("ledTick: 20 ms esp_timer running");
}

// The RGB mode for a usage frame: link lost blinks amber; otherwise the severity of the fresh, metered,
// non-ghost feeds (§5), off with none. Quiet hours turn it off (RGB stays off during a BOOT wake too).
void ledSetMode(uint8_t mode, bool quiet) {
  ledWant.mode = mode;
  ledWant.quiet = quiet;
  ledWant.demo = demoMode;
  const uint16_t g = g_theme[5];  // GLOW, C565 back to 8-bit channels
  const uint8_t r5 = (g >> 11) & 0x1F, g6 = (g >> 5) & 0x3F, b5 = g & 0x1F;
  ledWant.glowR = (uint8_t)((r5 << 3) | (r5 >> 2));
  ledWant.glowG = (uint8_t)((g6 << 2) | (g6 >> 4));
  ledWant.glowB = (uint8_t)((b5 << 3) | (b5 >> 2));
  ledWant.srvBaseMs = srvBaseMs;
  ledPublish();
}

void applyStatusLed() {
  uint8_t nWins[MAX_FEEDS], stale[MAX_FEEDS], ghost[MAX_FEEDS], lv[MAX_FEEDS];
  for (int i = 0; i < feedCount; i++) {
    nWins[i] = feeds[i].nWins;
    stale[i] = feeds[i].stale;
    ghost[i] = feeds[i].ghost;
    lv[i] = feeds[i].lv;
  }
  ledSetMode(cydLedUsageMode(linkUp, cydSeverity(nWins, stale, ghost, lv, feedCount)), quietHours);
}

// The up-crossing double blink (§5), raised by the tween engine at commit.
void ledBlink() {
  ledWant.blinkCount++;
  ledPublish();
}

// Before the timer starts: the LED dark, written directly (setup only).
void clearStatusLed() {
#if STATUS_LED
  ledDuty(LED_R_PIN, 0);
  ledDuty(LED_G_PIN, 0);
  ledDuty(LED_B_PIN, 0);
#endif
}

// Backlight (§3): applyBacklight() publishes the target and the ramp time, and ledTick walks the PWM there in
// a straight line: 1.5 s down to dark on entering quiet hours (or when a wake ends), 400 ms for every other
// change. A blocking poll no longer stalls it (Day 7: ledTick runs on its own timer).
uint8_t tierDuty() {
#if AUTO_DIM
  return blTier >= 2 ? BL_FULL : (blTier == 1 ? BL_MED : BL_LOW);
#else
  return BL_FULL;
#endif
}

// Quiet hours win: dark, or BL_LOW during a BOOT wake. Otherwise the ambient tier, floored at BL_MED in demo.
// snap jumps straight to the target (boot).
void applyBacklight(bool snap = false) {
  const uint8_t target = cydBacklightTarget(quietHours, !displayAsleep(), demoMode, tierDuty(), BL_LOW, BL_MED);
  ledWant.blLevel = target;
  ledWant.blRampMs = cydBacklightRampMs(quietHours, target);
  if (snap) ledWant.blSnapSeq++;
  ledPublish();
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

// ---- §4 data-change tween: state the draw code reads ---------------------------
// One track per feed slot, on its dial window (keyed by feed id + window code + thresholds + state; the
// arithmetic is cyd_motion.h). samp[] is what each feed draws now; drawn[] is what the panel shows (the last
// full render or step), so a step redraws only what changed between the two.
CydTrack tracks[MAX_FEEDS];
CydSample samp[MAX_FEEDS];
CydSample drawn[MAX_FEEDS];
// Day 8 up-crossing flash, per feed slot: on, timed from its tween's start (cydFlashRoleAt), and the role
// sampled with samp[] (sampleAll), so one frame draws one role throughout.
bool flashOn[MAX_FEEDS];
uint32_t flashT0[MAX_FEEDS];
uint8_t flashRole[MAX_FEEDS];
// Day 8 page-entry charge, per feed slot: the detail page's dial and digits, or the roster's bars (the digits
// then stay at their value). Cleared when the charge commits and on every retarget.
#define CHARGE_NONE 0
#define CHARGE_DETAIL 1
#define CHARGE_BARS 2
uint8_t chargeKind[MAX_FEEDS];
uint8_t drawnDialInk = CYD_FLASH_NONE;  // the detail dial's flash ink as drawn on the panel
uint16_t drawnBracketCol = 0;           // the L-brackets' colour as drawn on the panel
// Dirty-rect geometry, saved by the last full render so a step can redraw one bar or one digit box into the
// sprite without re-rendering the page (fix 8). Every bar of a tracked feed is recorded (the dial window and,
// since fix 7, the other windows too) with what it shows now; a step updates lit/lv as it redraws.
struct BarGeom {
  int16_t x, y, w, h;
  int8_t feed, win;     // feed slot and window index into feeds[feed].w
  bool dial;            // the dial window: follows `shown`; the others follow their own eased percent
  bool waiting, muted;
  int16_t rest;         // the window's static percent
  uint8_t restLv;
  int8_t lit;           // the marks lit now on the panel
  uint8_t lv;           // the level colour they are drawn in
  uint8_t ink;          // the flash ink they are drawn in (CYD_FLASH_NONE, _TEXT or _OFF)
};
#define MAX_BARS (MAX_FEEDS * 3)
BarGeom barGeoms[MAX_BARS];
int nBars = 0;
// Each feed's digit box: the seven-segment group (roster 2-4) or the FONT2 value text (dense rosters).
#define DIGITS_NONE 0
#define DIGITS_SEG 1
#define DIGITS_TEXT 2
struct DigitGeom {
  uint8_t kind;
  int16_t right, top;
  uint8_t h2, h3;       // DIGITS_SEG: the two- and three-digit heights (portrait 2-4 passes its row's h twice)
  bool waiting, muted;
  int16_t rest;         // the feed's static worst percent
  uint8_t restLv;
  CydRect box;          // where the drawn digits are now (a step clears the union of this and the new box)
};
DigitGeom dgeom[MAX_FEEDS];

// The drawn reading of feed i: the tween's sample while it has a track, else the static value. Digits follow
// the track only while `rest` is its target (the roster's worst `p` is the dial window's percent).
float shownPct(int i, int rest) { return tracks[i].valid ? samp[i].shown : (float)rest; }
// A roster charge moves the bars only: its digits stay at their value (§4 page entry).
bool digitsTracked(int i, int rest) {
  return tracks[i].valid && chargeKind[i] != CHARGE_BARS && cydRound(tracks[i].to) == rest;
}
int shownValue(int i, int rest) { return digitsTracked(i, rest) ? samp[i].value : rest; }
int shownCells(int i, int rest) { return digitsTracked(i, rest) ? samp[i].minCells : 0; }
// One level source for a tracked mark (Fable carry-forward 8): the thresholds, at rest and while moving. While
// moving the level follows `shown` (it changes as the needle passes a tick); at rest it is the target's level
// (cydSampleTrack), as the phone draws LEVELS[sample.level]. The server's `lv` colours only untracked marks
// and the labels, so a commit can never change colour for a frame.
uint8_t sampleLevel(const CydSample &s, bool valid, uint8_t restLv) { return valid ? s.level : restLv; }
uint8_t shownLevel(int i, uint8_t restLv) { return sampleLevel(samp[i], tracks[i].valid, restLv); }
// The digits' level: a roster charge holds them at their value, so they keep the target's level too.
uint8_t digitLevel(int i, uint8_t restLv) {
  if (tracks[i].valid && chargeKind[i] == CHARGE_BARS) return cydLevelIndex(tracks[i].to, tracks[i].wa, tracks[i].ca);
  return shownLevel(i, restLv);
}
// A non-dial window k of feed i (fix 7): it eases on the feed track's fraction from where it was drawn to its
// new percent, so every bar of a feed moves together. Its level colour follows its own eased value.
float shownWin(int i, int k, int rest) {
  return tracks[i].valid ? cydWindowShown(tracks[i], samp[i], k, rest) : (float)rest;
}
uint8_t shownWinLevel(int i, int k, int rest, uint8_t restLv) {
  if (!tracks[i].valid) return restLv;
  return cydLevelIndex(shownWin(i, k, rest), tracks[i].wa, tracks[i].ca);  // the thresholds, at rest too (item 8)
}
// The flash ink of feed i's marks now: text or off during the flash's first three phases, else none. Muted and
// waiting marks never flash (no flash starts on them; this keeps a draw honest regardless).
uint8_t flashInk(int i, bool quiet) { return quiet ? CYD_FLASH_NONE : cydFlashMarkInk(flashRole[i]); }

// ---- §3 glyphs -------------------------------------------------------------
// Shapes come from segments.h and positions from cyd_layout.h; both are checked on the host.

// A reading's group width at height h (digits plus the suffix cell), or 0 for a height with no metrics.
int digitGroupW(int h, int value, bool waiting, int minCells = 0) { return cydDigitGroupW(h, value, waiting, minCells); }

// Seven-segment reading, right-aligned to `right` with its top at `top`. Unlit segments are `line` (the
// CYD's ghost), the suffix is `dim`; waiting draws a plain `dim` `--` with no ghosts (ghost eights behind
// it would read as a number; phone glyphInk). Returns the group's left edge.
template <typename D>
int drawDigits(D &dev, int right, int top, int h, int value, bool waiting, uint16_t col, int minCells = 0) {
  const SegDigitSize *s = segDigitSize(h);
  if (!s) {  // a height missing from segments.h: skip the glyph rather than dereference null
    Serial.printf("no digit metrics for h%d\n", h);
    return right;
  }
  SegDigitLayout lay;
  segDigitLayout(s, value, waiting, minCells, &lay);  // minCells: a tween reserves its larger end's cells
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
// cannot hide it; the ticks keep their 2 px overhangs. ink is the Day 8 up-crossing flash (phone motionInk):
// text turns every lit mark `text`, off draws them unlit (`line`, ticks left uncovered).
template <typename D>
void drawBar(D &dev, int x, int y, int w, int h, float pct, bool waiting, uint16_t col, bool muted, int wa, int ca,
             uint8_t ink = CYD_FLASH_NONE) {
  const int cell = segBarCell(w);
  const int trim = segBarTrim(w);
  const int lit = waiting ? 0 : cydLitAt(pct, SEG_BAR_CELLS);  // a float during a tween
  const bool quiet = muted || waiting;
  uint16_t litCol = quiet ? COL_DIM : col;
  uint16_t needle = quiet ? COL_DIM : COL_TEXT;
  if (!quiet && ink == CYD_FLASH_TEXT) litCol = COL_TEXT;
  if (!quiet && ink == CYD_FLASH_OFF) litCol = needle = COL_LINE;
  for (int i = 0; i < SEG_BAR_CELLS; i++) {
    const uint16_t c = i >= lit ? COL_LINE : (i == lit - 1 ? needle : litCol);
    dev.fillRect(x + i * (cell + SEG_BAR_GAP), y, cell, h, c);
  }
  const int tickY = y - SEG_TICK_BAR_OVERHANG;
  const int tickH = h + 2 * SEG_TICK_BAR_OVERHANG;
  dev.fillRect(x + segBarTickX(wa, trim), tickY, SEG_TICK_W, tickH, quiet ? COL_DIM : COL_WARN);
  dev.fillRect(x + segBarTickX(ca, trim), tickY, SEG_TICK_W, tickH, quiet ? COL_DIM : COL_CRIT);
  if (lit > 0 && (quiet || ink != CYD_FLASH_OFF)) dev.fillRect(x + (lit - 1) * (cell + SEG_BAR_GAP), y, cell, h, needle);
}

// What bar g shows at the current sample: its percent and level colour.
float barShown(const BarGeom &g) {
  if (g.waiting) return 0;
  return g.dial ? shownPct(g.feed, g.rest) : shownWin(g.feed, g.win, g.rest);
}
uint8_t barLevel(const BarGeom &g) {
  return g.dial ? shownLevel(g.feed, g.restLv) : shownWinLevel(g.feed, g.win, g.rest, g.restLv);
}
// Only a feed's dial-window bar flashes (the roster bar of §4's up-crossing row); row bars never do.
uint8_t barInk(const BarGeom &g) { return g.dial ? flashInk(g.feed, g.waiting || g.muted) : CYD_FLASH_NONE; }
template <typename D>
void drawBarGeom(D &dev, const BarGeom &g) {
  const FeedData &f = feeds[g.feed];
  drawBar(dev, g.x, g.y, g.w, g.h, barShown(g), g.waiting, g.waiting ? COL_LINE : levelColor(barLevel(g)), g.muted,
          f.wa, f.ca, barInk(g));
}

// One window's bar of feed i (window win, the dial window if dial), drawn at the current sample and recorded
// for the step. A waiting feed passes win -1: an empty track that never moves.
template <typename D>
void drawWinBar(D &dev, int i, int win, bool dial, int x, int y, int w, int h, bool waiting, bool muted) {
  const FeedData &f = feeds[i];
  BarGeom g;
  g.x = (int16_t)x, g.y = (int16_t)y, g.w = (int16_t)w, g.h = (int16_t)h;
  g.feed = (int8_t)i, g.win = (int8_t)win, g.dial = dial, g.waiting = waiting || win < 0, g.muted = muted;
  g.rest = (int16_t)(win >= 0 ? f.w[win].pct : 0);
  g.restLv = win >= 0 ? f.w[win].lv : 0;
  g.lit = (int8_t)(g.waiting ? 0 : cydLitAt(barShown(g), SEG_BAR_CELLS));
  g.lv = barLevel(g);
  g.ink = barInk(g);
  drawBarGeom(dev, g);
  if (nBars < MAX_BARS) barGeoms[nBars++] = g;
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

// The brackets' colour (§4 up-crossing row): `line`, or during a flash on this page text, off (`bg`), text,
// then the level colour. Every flashing feed on the page counts, by cydBracketRole: TEXT > OFF > LEVEL > NONE,
// so array order never decides, and in the LEVEL phase the worst level among the flashing feeds wins (a warn and
// a crit flash at once end in crit), then `line` (Day 8 fix 11).
int animPage();
uint16_t bracketInk() {
  const int page = animPage();
  uint8_t roles[MAX_FEEDS], levels[MAX_FEEDS];
  for (int i = 0; i < feedCount; i++) {
    const bool onPage = page != -2 && (page < 0 || page == i);
    roles[i] = flashOn[i] && onPage ? flashRole[i] : (uint8_t)CYD_FLASH_NONE;
    levels[i] = cydLevelIndex(tracks[i].to, tracks[i].wa, tracks[i].ca);
  }
  const CydBracket b = cydBracketRole(roles, levels, feedCount);
  switch (b.role) {
    case CYD_FLASH_TEXT: return COL_TEXT;
    case CYD_FLASH_OFF: return COL_BG;
    case CYD_FLASH_LEVEL: return levelColor((uint8_t)b.level);
    default: return COL_LINE;
  }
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

// Feed i's FONT2 value text (`p%`, `999+` or a waiting `--`), right-aligned to `right`, recorded as its digit
// box. A step clears and pushes the union of the old and new boxes, so a narrower text (`999%` 33 px to
// `999+` 30 px) strands nothing (fix 9).
template <typename D>
void drawValueText(D &dev, int i, int right, int top, bool waiting, bool muted) {
  const FeedData &f = feeds[i];
  char value[8];
  if (waiting) snprintf(value, sizeof(value), "--");
  else cydPctText(value, sizeof(value), shownValue(i, f.worst));
  dev.setTextDatum(TR_DATUM);
  dev.setTextColor(waiting || muted ? COL_DIM : levelColor(digitLevel(i, f.lv)), COL_BG);
  dev.drawString(value, right, top, 2);
  DigitGeom &g = dgeom[i];
  g.kind = DIGITS_TEXT;
  g.right = (int16_t)right, g.top = (int16_t)top, g.h2 = g.h3 = 16;
  g.waiting = waiting, g.muted = muted;
  g.rest = (int16_t)f.worst, g.restLv = f.lv;
  g.box = cydValueBox(right, top, (int)dev.textWidth(value, 2));
}

// Feed i's seven-segment reading right-aligned to `right`, at the two- or three-digit height (h2, h3) for the
// value and its reserved cells, recorded as its digit box. Returns the group's left edge.
template <typename D>
int drawFeedDigits(D &dev, int i, int right, int top, int h2, int h3, bool waiting, bool muted) {
  const FeedData &f = feeds[i];
  const int v = shownValue(i, f.worst), mc = shownCells(i, f.worst);
  const int h = cydDigitH(h2, h3, v, waiting, mc);
  const int left = drawDigits(dev, right, top, h, v, waiting, muted ? COL_DIM : levelColor(digitLevel(i, f.lv)), mc);
  DigitGeom &g = dgeom[i];
  g.kind = DIGITS_SEG;
  g.right = (int16_t)right, g.top = (int16_t)top, g.h2 = (uint8_t)h2, g.h3 = (uint8_t)h3;
  g.waiting = waiting, g.muted = muted;
  g.rest = (int16_t)f.worst, g.restLv = f.lv;
  g.box = {(int16_t)left, (int16_t)top, (int16_t)(right - left), (int16_t)h};
  return left;
}

// The landscape-dense name slot's reserved value width: the widest formatted value the tween can print
// (cydValueSlotW over both ends), so the name keeps one width while the value counts (fix 9).
int valueSlotW(int i) {
  const FeedData &f = feeds[i];
  auto tw = [](const char *s) { return (int)tft.textWidth(s, 2); };
  if (f.nWins == 0) return tw("--");
  if (digitsTracked(i, f.worst) && !samp[i].idle)
    return cydValueSlotW(cydRound(tracks[i].from), cydRound(tracks[i].to), tw);
  return cydValueSlotW(f.worst, f.worst, tw);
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
    // Measured at the tween's size (§3): the reserved cells hold one width until the track settles.
    const int v = shownValue(i, f.worst), mc = shownCells(i, f.worst);
    h[i] = cydDigitH(L.h2, L.h3, v, waiting, mc);
    slotRight[i] = CYD_P_DIGIT_RIGHT - digitGroupW(h[i], v, waiting, mc) - 8;
    if ((int)dev.textWidth(f.name, 4) > slotRight[i] - CYD_EDGE) font4 = false;
  }
  const int font = font4 ? 4 : 2;
  for (int i = 0; i < feedCount; i++) {
    const FeedData &f = feeds[i];
    const int row = CYD_CONTENT_TOP + i * L.stride;
    const uint8_t state = feedState(f);
    const bool muted = marksMuted(state);
    const bool waiting = state == CYD_STATE_WAITING;
    drawFeedDigits(dev, i, CYD_P_DIGIT_RIGHT, row + 4, L.h2, L.h3, waiting, muted);  // h[i], from the same rule
    dev.setTextDatum(ML_DATUM);
    dev.setTextColor(textInk(), COL_BG);
    drawFitted(dev, f.name, CYD_EDGE, row + 4 + h[i] / 2, slotRight[i] - CYD_EDGE, font);

    dev.setTextDatum(TR_DATUM);
    if (waiting) {
      // No windows yet: one synthetic line, an empty track and WAITING.
      const int y = row + L.lineTop;
      drawWinBar(dev, i, -1, false, CYD_P_BAR_X, y + 3, CYD_P_BAR_RIGHT_STATE - CYD_P_BAR_X, CYD_P_BAR_H, true, false);
      dev.setTextColor(COL_DIM, COL_BG);
      dev.drawString(cydStateWord(state), CYD_P_DIGIT_RIGHT, y, 2);
      continue;
    }
    int pcts[3], lines[3], worstLine;
    const int nl = cydRosterLines(pcts, windowPcts(f, pcts), L.lines, lines, &worstLine);
    const int dial = cydDialWindow(pcts, f.nWins);  // the tracked window: its bar follows the tween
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
      // Every line's bar follows the feed's tween (fix 7): the dial window on `shown`, the others on their
      // own eased percent. The value text beside a line is a label and stays static.
      drawWinBar(dev, i, lines[j], lines[j] == dial, CYD_P_BAR_X, y + 3, barRight - CYD_P_BAR_X, CYD_P_BAR_H, false,
                 muted);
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
    drawValueText(dev, i, CYD_P_DIGIT_RIGHT, row + 2, waiting, muted);
    const int barW = CYD_P_DENSE_BAR_RIGHT - CYD_P_DENSE_BAR_X;
    drawWinBar(dev, i, dw ? (int)(dw - f.w) : -1, true, CYD_P_DENSE_BAR_X, row + 22, barW, CYD_P_DENSE_BAR_H, waiting,
               muted);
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
    drawWinBar(dev, i, dw ? (int)(dw - f.w) : -1, true, CYD_L_BAR_X, row + 24, CYD_L_BAR_RIGHT - CYD_L_BAR_X,
               CYD_L_BAR_H, waiting, muted);
    drawFeedDigits(dev, i, CYD_L_DIGIT_RIGHT, row + 4, CYD_L_H2, CYD_L_H3, waiting, muted);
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
    // The name's room is measured at the tween's widest formatted value (both ends, and every digit count and
    // suffix between), so it keeps one width while the value counts.
    const int valueW = valueSlotW(i);
    drawValueText(dev, i, x + CYD_L_CELL_W, row + 4, waiting, muted);
    dev.setTextDatum(TL_DATUM);
    dev.setTextColor(textInk(), COL_BG);
    drawFitted(dev, f.name, x, row + 4, CYD_L_CELL_W - valueW - 6, 2);
    drawCodeOrState(dev, f, x, row + 26, 56);
    drawWinBar(dev, i, dw ? (int)(dw - f.w) : -1, true, x + 60, row + 30, 79, CYD_L_BAR_H, waiting, muted);
  }
}

// The roster: every feed on one page (the server's sort puts the subscription tier first). Up to 4 feeds
// get big digits; 5-8 go dense.
template <typename D>
void drawRosterScreen(D &dev) {
  dev.fillScreen(COL_BG);
  drawHeader(dev, clockStr, !linkUp);
  drawnBracketCol = bracketInk();
  drawBrackets(dev, drawnBracketCol);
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
// Dial segments [lo, hi) at `lit` lit marks (a step redraws only the flipped ones; a full draw all 30).
// ink: the Day 8 flash, as drawBar (text: every lit segment `text`; off: drawn unlit).
template <typename D>
void drawDialSegs(D &dev, const CydDetail &d, int lit, int lo, int hi, bool quiet, uint16_t col,
                  uint8_t ink = CYD_FLASH_NONE) {
  uint16_t litCol = quiet ? COL_DIM : col;
  uint16_t needle = quiet ? COL_DIM : COL_TEXT;
  if (!quiet && ink == CYD_FLASH_TEXT) litCol = COL_TEXT;
  if (!quiet && ink == CYD_FLASH_OFF) litCol = needle = COL_LINE;
  for (int i = lo; i < hi; i++) {
    const uint32_t a0 = segDialStartDeg(i);
    const uint16_t c = i >= lit ? COL_LINE : (i == lit - 1 ? needle : litCol);
    dev.drawSmoothArc(d.cx, d.cy, d.r, d.ir, a0, a0 + SEG_DIAL_LIT_DEG, c, COL_BG, false);
  }
}

template <typename D>
void drawDial(D &dev, const CydDetail &d, float pct, bool waiting, uint16_t col, bool muted, int wa, int ca,
              uint8_t ink = CYD_FLASH_NONE) {
  const int lit = waiting ? 0 : cydLitAt(pct, SEG_DIAL_COUNT);  // a float during a tween
  const bool quiet = muted || waiting;
  drawDialSegs(dev, d, lit, 0, SEG_DIAL_COUNT, quiet, col, ink);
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

// The dial's reading, middle-centred on the digit datum, at the two- or three-digit size. Its dirty rect is
// cydDetailDigitBox (cyd_motion.h, host-checked inside the ring's inner radius).
template <typename D>
void drawDetailDigits(D &dev, const CydDetail &d, int value, bool waiting, uint16_t col, int minCells = 0) {
  const int h = cydDigitH(d.h2, d.h3, value, waiting, minCells);
  const int right = cydCentredRight(d.digitCx, digitGroupW(h, value, waiting, minCells));
  drawDigits(dev, right, d.digitCy - h / 2, h, value, waiting, col, minCells);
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
  // The dial and digits follow the tween's sample (§4); everything else is static.
  const uint16_t col = muted ? COL_DIM : levelColor(shownLevel(idx, dw ? dw->lv : f.lv));

  dev.fillScreen(COL_BG);
  drawHeader(dev, clockStr, !linkUp);
  drawnBracketCol = bracketInk();
  drawBrackets(dev, drawnBracketCol);
  drawDetailName(dev, d, f.name, textInk());
  drawnDialInk = flashInk(idx, muted || waiting);
  drawDial(dev, d, shownPct(idx, pct), waiting, col, muted, f.wa, f.ca, drawnDialInk);
  drawDetailDigits(dev, d, shownValue(idx, pct), waiting, col, shownCells(idx, pct));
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
      // The row's bar eases with the dial (fix 7); its value text is a label and stays static.
      drawWinBar(dev, idx, rows[j], false, CYD_DL_COL_X, top + CYD_DL_BAR_DY, CYD_DL_COL_RIGHT - CYD_DL_COL_X,
                 CYD_DL_BAR_H, false, muted);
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
      drawWinBar(dev, idx, rows[j], false, CYD_DP_BAR_X, cydLineBarTop(top, CYD_DP_BAR_H), barRight - CYD_DP_BAR_X,
                 CYD_DP_BAR_H, false, muted);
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
  drawnBracketCol = COL_LINE;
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
  nBars = 0;  // the drawers record this frame's bars and digit boxes for the step
  for (int i = 0; i < MAX_FEEDS; i++) dgeom[i].kind = DIGITS_NONE;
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

// ---- §4 tween engine -------------------------------------------------------------
// What the panel shows, so a step knows what it may skip:
//   pushedValid    the panel shows a frame of the sprite (any direct draw over the panel clears it);
//   pushedSig      that frame's layout (frameSig: what the current page lays out from the tween);
//   pushedLabelSig its static labels (labelSig: every text and colour that is not a tween-driven mark);
//   pushedMarkSig  its marks and digits as drawn (markSig, kept current by every step);
//   sprFrame       the sprite holds that frame (a sprite reallocated after a poll is blank until rebuilt).
// A step whose frameSig differs, or with no panel or sprite frame, renders and pushes in full (rule 5).
// Otherwise it repaints only the dirty bars and digit boxes into the sprite and pushes those rects (rule 4).
uint32_t pushedSig = 0;
uint32_t pushedLabelSig = 0;
uint32_t pushedMarkSig = 0;
uint32_t lastStepMs = 0;
bool stepSnapEnabled = true;  // the bench turns the runtime 50 ms snap off and reports the step instead
bool stepSnapLogged = false;  // a step over CYD_STEP_SNAP_MS is logged once
// What the last animStep did, and how long it took in all (commit, sample, draw, push, and any snap).
#define STEP_NONE 0   // nothing to push
#define STEP_RECTS 1  // dirty rects only
#define STEP_FULL 2   // a rule 5 full render and push (a layout change, or no frame on the panel)
#define STEP_SNAP 3   // the 700 ms deadline or a slow step snapped the tween
uint8_t lastStepKind = STEP_NONE;
uint32_t lastStepUs = 0;
uint32_t rectPushes = 0;  // dirty rects pushed since boot (a step compares before and after)
uint32_t fullPushes = 0;  // full sprite pushes since boot (the bench checks a charge's zero frame)
uint32_t digitRedraws = 0;  // digit boxes redrawn by a step since boot (the bench checks roster digits hold)

// The page on screen: -2 cold start (nothing animates), -1 the roster, else the detail page's feed index.
int animPage() {
  if (cydFrameMode(linkUp, haveGood) == CYD_FRAME_COLD) return -2;
  if (!cydRosterShown(feedCount)) return 0;
  if (screen >= pageCount && screen < pageCount + feedCount) return screen - pageCount;
  return -1;
}

// Something can animate on the panel: a sprite, awake, and no overlay (reset countdown, OTA failure line).
bool animLive() { return sprOk && !displayAsleep() && !resetCountdown && !otaFailShown; }

// The up-crossing flash (§4, Day 8): a tween that ended with an up-crossing at a normal commit (snapped false)
// flashes its feed's marks and the brackets, if the feed is on the page: the detail page's dial, or its roster
// bar. Phases run from the tween's start (startMs), 450-690 ms, the LED's double blink beside it. A forced
// commit (snapped: a finish or cancel, the 700 ms deadline, a slow step, a snapped retarget) never flashes, and
// CYD_SNAP_FLASH 1 turns the flash off.
void onTweenUpCrossing(int i, bool snapped, uint32_t startMs) {
  if (i < 0 || i >= feedCount) return;
  const int page = animPage();
  const bool onPage = page != -2 && (page < 0 || page == i);
  if (!cydFlashEligible(snapped, CYD_SNAP_FLASH != 0, animLive(), onPage, marksMuted(feedState(feeds[i])))) return;
  flashOn[i] = true;
  flashT0[i] = startMs;
}

void sampleAll(uint32_t now) {
  for (int i = 0; i < feedCount; i++) {
    if (tracks[i].valid) samp[i] = cydSampleTrack(tracks[i], now);
    flashRole[i] = flashOn[i] ? cydFlashRoleAt(now, flashT0[i]) : CYD_FLASH_NONE;
    // Past 690 ms the flash is over; this sample (role none) is the frame that restores the marks.
    if (flashOn[i] && cydFlashPhase((int32_t)(now - flashT0[i])) > 3) flashOn[i] = false;
  }
}

// The three predicates (Day 8 item 1; cyd_motion.h holds the per-track rules):
//   needs stepping  a moving track, pending ones included (the loop wakes when a demo tween's start comes);
//   busy            a started, moving track: rule 3's poll deferral and the 50 ms snap apply to these only;
//   finishes        animFinish commits started tracks (and charges); animCancel commits pending ones too.
bool anyMoving() {
  for (int i = 0; i < feedCount; i++)
    if (cydTrackNeedsStep(tracks[i])) return true;
  return false;
}
// A charge row waiting for its stagger counts as busy (Day 8 fix 4): its zero frame is on screen, so a due poll
// waits for the charge (up to the cap) instead of snapping rows that have not moved yet.
bool anyBusy(uint32_t now) {
  for (int i = 0; i < feedCount; i++)
    if (cydTrackBusy(tracks[i], now, chargeKind[i] != CHARGE_NONE)) return true;
  return false;
}
bool flashBusy() {
  for (int i = 0; i < feedCount; i++)
    if (flashOn[i]) return true;
  return false;
}
// A flash phase changed since the last sample: step on this pass, so each phase lands on its 60 ms edge.
bool flashDue(uint32_t now) {
  for (int i = 0; i < feedCount; i++)
    if (flashOn[i] && (cydFlashRoleAt(now, flashT0[i]) != flashRole[i] ||
                       cydFlashPhase((int32_t)(now - flashT0[i])) > 3))
      return true;
  return false;
}

// A track at its 450 ms commit (or past the 700 ms deadline): the loop steps it on this pass, not on the
// next 33 ms gate.
bool anyDue(uint32_t now) {
  for (int i = 0; i < feedCount; i++)
    if (tracks[i].valid && cydTrackDue(tracks[i], now)) return true;
  return false;
}

// Busy: a started tween, a charge (pending stagger rows included) or a flash is on screen, so a due poll waits
// (rule 3). Nothing animates without the sprite, asleep, or under an overlay, so then nothing is busy. A pending
// demo tween is not busy: the poll grid never lands inside one, and a poll that did would keep it (animFinish).
bool animBusy() { return animLive() && (anyBusy(millis()) || flashBusy()); }
// The sampler runs: anything moving (pending included) or flashing.
bool animNeedsStep() { return animLive() && (anyMoving() || flashBusy()); }
// The loop's gate: every CYD_STEP_MS, and on any pass where a track commits, passes its deadline, or a flash
// phase turns.
bool animGate(uint32_t now) {
  return animNeedsStep() && (now - lastStepMs >= CYD_STEP_MS || anyDue(now) || flashDue(now));
}

// Commit the tracks that finish (cydTrackFinishes): with cancel every moving one, else the started ones; a
// page-entry charge always lands. An up-crossing bumps the LED blink counter and raises the hook as snapped.
bool commitTracks(bool cancel, uint32_t now) {
  bool any = false;
  for (int i = 0; i < MAX_FEEDS; i++) {
    if (!cydTrackFinishes(tracks[i], now, cancel || chargeKind[i] != CHARGE_NONE)) continue;
    any = true;
    chargeKind[i] = CHARGE_NONE;
    const uint32_t start = tracks[i].startMs;  // read before the commit zeroes it (a forced commit never flashes)
    if (cydCommitTrack(tracks[i])) {
      ledBlink();
      onTweenUpCrossing(i, true, start);
    }
  }
  return any;
}
bool commitAll() { return commitTracks(true, millis()); }

// End every flash at once (a finish or cancel): the caller's render restores the marks and brackets.
bool endFlashes() {
  bool any = false;
  for (int i = 0; i < MAX_FEEDS; i++) {
    any = any || flashOn[i];
    flashOn[i] = false;
    flashRole[i] = CYD_FLASH_NONE;
  }
  return any;
}

// The layout the current page takes from the tween (fix 10). Only what moves other ink is hashed:
//   - portrait roster, 2-4 feeds: each feed's digit height and group width (the name's slot and middle);
//   - landscape roster, 5-8 feeds: each feed's reserved value slot (the name's room);
//   - detail page: the feed shown (its digit box is a dirty rect inside the ring, so nothing moves).
// Other rosters keep every box in place, and a feed off the page never counts.
uint32_t frameSig() {
  const int32_t page[5] = {screen, landscape, linkUp, haveGood, feedCount};
  uint32_t h = cydFnv(2166136261u, page, sizeof(page));
  const int ap = animPage();
  if (ap == -2) return h;
  if (ap >= 0) return cydFnvStr(h, feeds[ap].id);
  if (!landscape && feedCount <= 4) {
    const CydRosterP L = cydRosterPortrait(feedCount);
    for (int i = 0; i < feedCount; i++) {
      const FeedData &f = feeds[i];
      const bool waiting = f.nWins == 0;
      const int v = shownValue(i, f.worst), mc = shownCells(i, f.worst);
      const int dh = cydDigitH(L.h2, L.h3, v, waiting, mc);
      const int32_t m[2] = {dh, digitGroupW(dh, v, waiting, mc)};
      h = cydFnv(h, m, sizeof(m));
    }
  } else if (landscape && feedCount > 4) {
    for (int i = 0; i < feedCount; i++) {
      const int32_t w = valueSlotW(i);
      h = cydFnv(h, &w, sizeof(w));
    }
  }
  return h;
}

// Everything static the frame prints (fix 11): the frame minus the tween-driven marks and digits. A tween's
// start frame whose labels match the panel is rebuilt into the sprite without a push (rule 1). A dial
// window's percent counts only where it is printed as a label (a BAL window, or one with no reset).
uint32_t labelSig() {
  const int32_t page[7] = {screen, landscape, linkUp, haveGood, feedCount, demoMode, alerts};
  uint32_t h = cydFnv(2166136261u, page, sizeof(page));
  h = cydFnv(h, g_theme, sizeof(g_theme));
  h = cydFnvStr(h, hdrTitle);
  if (cydFrameMode(linkUp, haveGood) == CYD_FRAME_COLD) return cydFnvStr(h, linkDownMsg);
  if (!linkUp) h = cydFnvStr(h, lastGoodHhmm);
  int32_t foot[2] = {0, 0};  // the footer's eligible count and worst level
  for (int i = 0; i < feedCount; i++) {
    const FeedData &f = feeds[i];
    if (cydFeedState(f.nWins, f.stale, f.ghost) != CYD_STATE_NONE) continue;
    foot[0]++;
    if (f.lv > foot[1]) foot[1] = f.lv;
  }
  h = cydFnv(h, foot, sizeof(foot));
  const int ap = animPage();
  for (int i = 0; i < feedCount; i++) {
    if (ap >= 0 && i != ap) continue;  // a detail page prints one feed
    const FeedData &f = feeds[i];
    h = cydFnvStr(h, f.id);
    h = cydFnvStr(h, f.name);
    h = cydFnvStr(h, f.unit);
    h = cydFnvStr(h, f.worstDisp);
    h = cydFnvStr(h, f.eta);
    int pcts[3];
    const int dial = cydDialWindow(pcts, windowPcts(f, pcts));
    const int32_t fv[7] = {f.nWins, f.stale, f.ghost, f.wa, f.ca, dial, linkUp};
    h = cydFnv(h, fv, sizeof(fv));
    for (int k = 0; k < f.nWins && k < 3; k++) {
      const WinData &w = f.w[k];
      h = cydFnvStr(h, w.k);
      h = cydFnvStr(h, w.disp);
      const bool printed = k != dial || !strcmp(w.k, "BAL") || w.resetMin < 0;
      const int32_t wv[3] = {(int32_t)w.resetMin, printed ? w.pct : -1, printed ? w.lv : -1};
      h = cydFnv(h, wv, sizeof(wv));
      if (f.nWins == 1) {
        const int32_t ul[2] = {(int32_t)w.used, (int32_t)w.limit};
        h = cydFnv(h, ul, sizeof(ul));
      }
    }
  }
  return h;
}

// The marks and digits as drawn now: every recorded bar's lit count and level, each roster digit box's value,
// cells and level, and the detail dial's. Steps keep pushedMarkSig current, so a rebuilt start frame is
// pushed when a snapped reading changed what the panel shows, even with every label the same.
uint32_t markSig() {
  uint32_t h = 2166136261u;
  for (int b = 0; b < nBars; b++) {
    const int32_t v[5] = {barGeoms[b].feed, barGeoms[b].win, barGeoms[b].lit, barGeoms[b].lv, barGeoms[b].ink};
    h = cydFnv(h, v, sizeof(v));
  }
  for (int i = 0; i < feedCount; i++) {
    const DigitGeom &g = dgeom[i];
    if (g.kind == DIGITS_NONE) continue;
    const int32_t v[4] = {i, shownValue(i, g.rest), shownCells(i, g.rest), digitLevel(i, g.restLv)};
    h = cydFnv(h, v, sizeof(v));
  }
  const int ap = animPage();
  if (ap >= 0) {
    const FeedData &f = feeds[ap];
    const WinData *dw = dialWin(f);
    const int pct = dw ? dw->pct : 0;
    const int32_t v[5] = {dw ? cydLitAt(shownPct(ap, pct), SEG_DIAL_COUNT) : 0, shownLevel(ap, dw ? dw->lv : f.lv),
                          shownValue(ap, pct), shownCells(ap, pct), drawnDialInk};
    h = cydFnv(h, v, sizeof(v));
  }
  const int32_t bc = ap == -2 ? COL_LINE : drawnBracketCol;  // the flash's bracket colour (Day 8)
  h = cydFnv(h, &bc, sizeof(bc));
  return h;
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

// Render the current page at the current sample. With the sprite it always lands in the sprite; it is pushed
// in full unless rebuildOnly and the panel already shows that frame (layout, labels and marks all match):
// rule 1's rebuild without a push, for a tween's start frame and for a sprite reallocated after a poll. now is
// the sample time: a poll passes retargetAll's own `now`, so the start frame is the retarget's frame (Fable
// carry-forward 7). A full render replaces any OTA failure line.
void renderAt(bool rebuildOnly, uint32_t now) {
  if (!sprOk) commitAll();  // rule 1: without the sprite, render direct and nothing animates
  sampleAll(now);
  otaFailShown = false;
  if (sprOk) {
    renderScreen(spr);
    sprFrame = true;
    for (int i = 0; i < feedCount; i++) drawn[i] = samp[i];
    const uint32_t fs = frameSig(), ls = labelSig(), ms = markSig();
    if (rebuildOnly && pushedValid && fs == pushedSig && ls == pushedLabelSig && ms == pushedMarkSig) {
      linkFrameShown = !linkUp;
      panelCurrent = true;
      paintClock();  // the panel's clock patch is the only part that moves on its own
      return;
    }
    spr.pushSprite(0, 0);
    fullPushes++;
    pushedSig = fs;
    pushedLabelSig = ls;
    pushedMarkSig = ms;
    pushedValid = true;
  } else {
    renderScreen(tft);
    pushedValid = false;
    for (int i = 0; i < feedCount; i++) drawn[i] = samp[i];
  }
  panelCurrent = true;
  linkFrameShown = !linkUp;
  strncpy(lastClock, clockStr, sizeof(lastClock) - 1);
  lastClock[sizeof(lastClock) - 1] = 0;
}
void renderCurrent(bool rebuildOnly = false) { renderAt(rebuildOnly, millis()); }

// A failed poll. The current page re-renders muted (or cold start, without a last good payload), pushed once
// per transition rather than on every failed poll; cold start also re-pushes when its printed reason changes.
// In quiet hours nothing is pushed: the BOOT wake renders it. Under the reset countdown nothing is drawn over
// the overlay; releasing or cancelling it repaints.
void showLinkDown(const char *msg) {
  animCancel(false);  // rule 2: the tween lands, pending ones too; the render below is the one full push (fix 12)
  const bool wasUp = linkUp;
  const bool reasonChanged = strcmp(msg, linkDownMsg) != 0;
  linkUp = false;
  if (msg != linkDownMsg) strlcpy(linkDownMsg, msg, sizeof(linkDownMsg));
  applyStatusLed();
  lastFrameSig = "";
  makeSprite();  // §4 buffer rule 1: every fetch exit gets its sprite back, pushed or not
  if (displayAsleep() || resetCountdown) {
    linkFrameShown = false;
    return;
  }
  const bool cold = cydFrameMode(linkUp, haveGood) == CYD_FRAME_COLD;
  // A repeated outage only rebuilds the sprite from the current samples (fix 11); a transition pushes.
  // Without a sprite a render goes straight to the panel, so a repeated outage draws nothing (as Day 6).
  const bool push = cydLinkLostPush(wasUp, linkFrameShown, cold, reasonChanged);
  if (push || sprOk) renderCurrent(!push);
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

// A tap or BOOT while the OTA failure line shows dismisses it and repaints the usage frame (Day 8 fix 15), as
// its 3 s timeout does; the page change, if any, follows in enterScreen.
void dismissOtaFail() {
  if (!otaFailShown) return;
  otaFailShown = false;
  lastFrameSig = "";
  if (!displayAsleep() && !resetCountdown) repaint();
}

// A quiet-hours wake: one static render, then the ramp up to BL_LOW (frame first, so the pre-quiet frame never
// shows). The panel stays static for the 30 s: no auto-rotate; polls and the clock still update it.
void startWake() {
  wakeActive = true;
  wakeStartMs = millis();
  repaint();
  applyBacklight();
}

// ---- §4 tween: retarget, step, finish -------------------------------------------------

// Rule 2: land the motion, end every flash, and with push (and a panel to push to) render once in full. Without
// push the caller's own full render follows. Two strengths (Day 8 item 1):
//   animFinish  routine: started tracks and charges commit; a pending demo tween survives (the poll that made
//               it, a sprite drop inside a fetch, an orientation flip, the deadline and slow-step snaps);
//   animCancel  everything commits, pending tracks snap to their targets: a page change (tap, BOOT,
//               auto-rotate, the pin), link loss, quiet entry, the reset countdown, OTA and a web update.
void animLand(bool cancel, bool push) {
  const uint32_t now = millis();
  const bool committed = commitTracks(cancel, now);
  const bool flashed = endFlashes();
  if (!committed && !flashed) return;
  sampleAll(now);
  if (push && sprOk && !displayAsleep() && !resetCountdown && !otaActive) renderCurrent();
  else panelDirty();  // the panel still shows a mid-tween frame; the next render is a full one
}
void animFinish(bool push) { animLand(false, push); }
void animCancel(bool push) { animLand(true, push); }

// New readings: each feed's dial window retargets its track (matched by key, so a reordered roster keeps
// its tweens), and the feed's other windows ride the same track (fix 7). relink snaps without an LED blink;
// snap (no sprite, asleep, quiet hours, the reset countdown) and the page's snap switch snap, but an
// up-crossing on the same key still blinks the LED (fix 3). startAtMs is the tween's start: now, or the demo
// clock's do + 8000k + 1000 (a pending tween, which a retarget to the same target keeps as it is).
void retargetAll(uint32_t now, bool relink, bool snap, uint32_t startAtMs) {
  CydTrack old[MAX_FEEDS];
  memcpy(old, tracks, sizeof(old));
  for (int i = 0; i < MAX_FEEDS; i++) chargeKind[i] = CHARGE_NONE;  // slots may move: a charge never carries over
  const bool pageSnap = animPage() == -1 ? CYD_SNAP_ROSTER : CYD_SNAP_DIAL;
  const bool snapIt = relink || snap || pageSnap;
  for (int i = 0; i < MAX_FEEDS; i++) {
    const WinData *dw = i < feedCount ? dialWin(feeds[i]) : nullptr;
    if (!dw) {
      tracks[i].valid = false;
      continue;
    }
    const FeedData &f = feeds[i];
    const uint8_t state = feedState(f);
    const bool muted = marksMuted(state);
    const uint32_t key = cydTrackKey(f.id, dw->k, f.wa, f.ca, state);
    const CydTrack *prev = nullptr;
    for (int j = 0; j < MAX_FEEDS && !prev; j++)
      if (old[j].valid && old[j].key == key) prev = &old[j];
    const float to = (float)dw->pct;
    if (snapIt && !relink && cydSnapUpCrossing(prev, key, to, f.wa, f.ca, now, muted)) {
      ledBlink();
      onTweenUpCrossing(i, true, now);
    }
    const CydTrack t = cydRetarget(prev, key, to, f.wa, f.ca, now, snapIt, muted, startAtMs);
    const int n = f.nWins < 3 ? f.nWins : 3;
    float pcts[3] = {0.0f, 0.0f, 0.0f};
    const char *codes[3] = {"", "", ""};
    for (int k = 0; k < n; k++) {
      pcts[k] = (float)f.w[k].pct;
      codes[k] = f.w[k].k;
    }
    tracks[i] = cydRetargetWindows(t, prev, pcts, n, cydWindowSig(codes, n), now, snapIt, startAtMs);
  }
  sampleAll(now);
}

// Page-entry charge (§4): tween feed i from 0 up to its target, starting at startAtMs. kind CHARGE_DETAIL moves
// the dial and digits; CHARGE_BARS moves every bar of the feed and holds its digits at their value. A moving
// track commits first, so its up-crossing still blinks (fix 19); a charge itself never flashes. A muted feed
// (stale, tracked, link lost) is not charged: its dim marks would read as live motion. Returns whether it charges.
bool animChargeFeed(int i, uint8_t kind, uint32_t startAtMs) {
  if (i < 0 || i >= feedCount || !tracks[i].valid || marksMuted(feedState(feeds[i]))) return false;
  bool charged = false;
  if (cydChargeTrack(tracks[i], 0.0f, startAtMs, &charged)) {
    ledBlink();
    onTweenUpCrossing(i, true, startAtMs);
  }
  if (!charged) return false;
  if (kind == CHARGE_BARS) cydChargeWindows(tracks[i]);
  chargeKind[i] = kind;
  return true;
}

// Page entry (§4): the zero frame is pushed in full, then the page charges over 450 ms: a detail page's dial
// and digits, or the roster's bars, each visual row 30 ms after the one above (cydChargeRow: the landscape 5-8
// roster staggers by i / 2). cydEntryChargeOn decides whether this page charges at all: CYD_ROSTER_CHARGE 0, a
// sampler slower than 33 ms or CYD_SNAP_ROSTER makes roster entry static; CYD_SNAP_DIAL makes detail entry (and
// the boot detail self-test) static. Nothing charges without a live panel, on a lost link, in quiet hours or on
// cold start. Without a charge this is one plain full render, with no zero frame. The caller has cancelled any
// motion (animCancel) or knows nothing moves. Returns whether a charge runs; lastStepMs is then its start.
bool pageEnterRender(uint32_t now) {
  const int page = animPage();
  bool any = false;
  if (animLive() && linkUp && !quietHours && page != -2 &&
      cydEntryChargeOn(page == -1, CYD_ROSTER_CHARGE, CYD_STEP_MS, CYD_SNAP_DIAL, CYD_SNAP_ROSTER)) {
    if (page >= 0) {
      any = animChargeFeed(page, CHARGE_DETAIL, now);
    } else {
      for (int i = 0; i < feedCount; i++)
        any = animChargeFeed(i, CHARGE_BARS, now + cydChargeRowStart(cydChargeRow(i, landscape, feedCount))) || any;
    }
  }
  renderAt(false, now);  // the zero frame: every charging mark at 0, the rest of the page as it stands
  if (!any) return false;
  // A full push is ~46 ms of SPI: the charge's 450 ms run from when the zero frame is up, not from before it.
  const uint32_t t = millis();
  for (int i = 0; i < feedCount; i++) {
    if (chargeKind[i] == CHARGE_DETAIL) tracks[i].startMs = t;
    else if (chargeKind[i] == CHARGE_BARS) tracks[i].startMs = t + cydChargeRowStart(cydChargeRow(i, landscape, feedCount));
  }
  lastStepMs = t;
  return true;
}

// A page change (tap, BOOT, auto-rotate, the pin, a payload that moved the page): motion is cancelled (a pending
// demo tween snaps to its target), and the new page enters with its charge. An OTA failure line is dismissed
// first, so the entry is live (Day 8 fix 15).
void enterScreen(int next) {
  otaFailShown = false;
  animCancel(false);
  screen = next;
  makeSprite();
  pageEnterRender(millis());
}

// One dirty rect from the sprite, clipped to the panel and clear of the clock patch.
void pushRect(CydRect r) {
  r = cydRectClip(r, scrW, scrH);
  if (cydRectEmpty(r)) return;
  spr.pushSprite(r.x, r.y, r.x, r.y, r.w, r.h);
  rectPushes++;
}

// Every recorded bar whose lit marks or level changed is redrawn into the sprite (cells, needles and ticks,
// RAM only) and only the flipped span is pushed (fix 8).
void stepBars() {
  for (int b = 0; b < nBars; b++) {
    BarGeom &g = barGeoms[b];
    if (g.waiting || !tracks[g.feed].valid) continue;
    const int lit = cydLitAt(barShown(g), SEG_BAR_CELLS);
    const uint8_t lv = barLevel(g);
    const uint8_t ink = barInk(g);
    int lo, hi;
    // A flash phase recolours every lit mark, as a level change does.
    if (cydFlipRange(g.lit, lit, lv != g.lv || ink != g.ink, &lo, &hi)) {
      drawBarGeom(spr, g);
      pushRect(cydBarCellsBox(g.x, g.y, g.h, segBarCell(g.w), lo, hi));
    }
    g.lit = (int8_t)lit;
    g.lv = lv;
    g.ink = ink;
  }
}

// The four L-bracket corners (8x8 each), pushed when a flash phase changes their colour. They sit below the
// header rule, clear of the clock patch.
void stepBrackets() {
  const uint16_t bc = bracketInk();
  if (bc == drawnBracketCol) return;
  drawBrackets(spr, bc);
  const int16_t a = CYD_BRACKET_ARM, top = CYD_CONTENT_TOP, bot = (int16_t)cydContentBottom(scrH);
  const int16_t r = (int16_t)(scrW - a);
  pushRect({0, top, a, a});
  pushRect({r, top, a, a});
  pushRect({0, (int16_t)(bot - a), a, a});
  pushRect({r, (int16_t)(bot - a), a, a});
  drawnBracketCol = bc;
}

// Roster step: no page render. Dirty bars as above; each digit box whose integer, reserved cells or level
// changed is cleared and redrawn into the sprite, and the union of its old and new boxes is pushed, so a
// narrower value (`999%` 33 px to `999+` 30 px) strands nothing (fixes 8 and 9).
void stepRoster() {
  stepBars();
  for (int i = 0; i < feedCount; i++) {
    DigitGeom &g = dgeom[i];
    if (g.kind == DIGITS_NONE || g.waiting || !digitsTracked(i, g.rest)) continue;
    const CydSample &a = drawn[i], &b = samp[i];
    const uint8_t la = sampleLevel(a, true, g.restLv), lb = sampleLevel(b, true, g.restLv);
    if (!cydDigitsChanged(a, b) && la == lb) continue;
    const uint16_t col = g.muted ? COL_DIM : levelColor(lb);
    CydRect box;
    digitRedraws++;
    if (g.kind == DIGITS_SEG) {
      const int h = cydDigitH(g.h2, g.h3, b.value, false, b.minCells);
      const int w = cydDigitGroupW(h, b.value, false, b.minCells);
      box = {(int16_t)(g.right - w), g.top, (int16_t)w, (int16_t)h};
      const CydRect u = cydRectUnion(g.box, box);
      spr.fillRect(u.x, u.y, u.w, u.h, COL_BG);
      drawDigits(spr, g.right, g.top, h, b.value, false, col, b.minCells);
      pushRect(u);
    } else {
      char text[8];
      cydPctText(text, sizeof(text), b.value);
      box = cydValueBox(g.right, g.top, (int)spr.textWidth(text, 2));
      const CydRect u = cydRectUnion(g.box, box);
      spr.fillRect(u.x, u.y, u.w, u.h, COL_BG);
      spr.setTextDatum(TR_DATUM);
      spr.setTextColor(col, COL_BG);
      spr.drawString(text, g.right, g.top, 2);
      pushRect(u);
    }
    g.box = box;
  }
}

// Detail step: only the dial segments that flipped (plus both needles), the digit box and the other windows'
// row bars are redrawn into the sprite and pushed; the arcs are the expensive part, so the page is not
// re-rendered.
void stepDetail(int idx) {
  stepBars();  // the rows (fix 7)
  if (!tracks[idx].valid) return;
  const FeedData &f = feeds[idx];
  const CydDetail d = cydDetail(landscape);
  const uint8_t state = feedState(f);
  const bool waiting = state == CYD_STATE_WAITING;
  const bool muted = marksMuted(state);
  const WinData *dw = dialWin(f);
  const int pct = dw ? dw->pct : 0;
  const uint8_t rest = dw ? dw->lv : f.lv;
  const CydSample &a = drawn[idx], &b = samp[idx];
  const uint8_t la = sampleLevel(a, true, rest), lb = sampleLevel(b, true, rest);
  const uint16_t col = muted ? COL_DIM : levelColor(lb);
  const int litA = waiting ? 0 : cydLitAt(a.shown, SEG_DIAL_COUNT);
  const int litB = waiting ? 0 : cydLitAt(b.shown, SEG_DIAL_COUNT);
  const uint8_t ink = flashInk(idx, muted || waiting);
  int lo, hi;
  if (cydFlipRange(litA, litB, la != lb || ink != drawnDialInk, &lo, &hi)) {
    drawDialSegs(spr, d, litB, lo, hi, muted || waiting, col, ink);
    pushRect(cydDialSegBox(d.cx, d.cy, d.r, d.ir, lo, hi));
  }
  drawnDialInk = ink;
  if (digitsTracked(idx, pct) && (cydDigitsChanged(a, b) || la != lb)) {
    const CydRect box = cydRectUnion(cydDetailDigitBox(d, a.value, waiting, a.minCells),
                                     cydDetailDigitBox(d, b.value, waiting, b.minCells));
    spr.fillRect(box.x, box.y, box.w, box.h, COL_BG);
    drawDetailDigits(spr, d, b.value, waiting, col, b.minCells);
    pushRect(box);
    digitRedraws++;
  }
}

// One step: snap anything past the 700 ms deadline (one full push), commit what is due (an up-crossing blinks
// the LED), then draw the sample: a full render on a layout change (rule 5), else dirty rects. The whole step
// is timed (fix 13). A rect step slower than CYD_STEP_SNAP_MS snaps the tween (logged once); a rule 5 full
// push does not, as it sets no motion cadence (spec §4 frame budget).
void animStep(uint32_t now) {
  const int64_t t0 = esp_timer_get_time();
  const uint32_t pushes0 = rectPushes;
  uint8_t kind = STEP_NONE;
  const int page = animPage();
  bool overdue = false;
  for (int i = 0; i < feedCount; i++)
    if (tracks[i].valid && cydTrackOverdue(tracks[i], now)) overdue = true;
  if (page == -2) {
    animCancel(false);  // cold start: nothing animates
  } else if (overdue) {
    Serial.println("tween: past the 700 ms deadline, snapped");
    animFinish(true);
    kind = STEP_SNAP;
  } else {
    // A roster charge row that commits keeps CHARGE_BARS until this step has drawn it (Day 8 fix 5): its digits
    // were drawn at their value in the zero frame, and clearing it first would make stepRoster see the last
    // mid-charge sample against the target and erase and push every committed row's digit box.
    uint32_t barsLanded = 0;
    for (int i = 0; i < feedCount; i++) {
      if (!tracks[i].valid || !cydTrackDue(tracks[i], now)) continue;
      const uint32_t start = tracks[i].startMs;  // the flash is timed from the tween's start
      if (chargeKind[i] == CHARGE_BARS) barsLanded |= 1u << i;
      else chargeKind[i] = CHARGE_NONE;
      if (cydCommitTrack(tracks[i])) {
        ledBlink();  // the LED's double blink starts at this commit; the screen flash's phase 0 is now too
        onTweenUpCrossing(i, false, start);
      }
    }
    sampleAll(now);
    if (!pushedValid || !sprFrame || frameSig() != pushedSig) {
      for (int i = 0; i < feedCount; i++)
        if (barsLanded & (1u << i)) chargeKind[i] = CHARGE_NONE;  // a full render redraws every digit anyway
      renderAt(false, now);  // rule 5: the layout changed (or the panel holds no sprite frame): one full push
      kind = STEP_FULL;
    } else {
      if (page == -1) stepRoster();
      else stepDetail(page);
      stepBrackets();
      for (int i = 0; i < feedCount; i++) drawn[i] = samp[i];
      for (int i = 0; i < feedCount; i++)
        if (barsLanded & (1u << i)) chargeKind[i] = CHARGE_NONE;  // drawn, so the mark signature sees it at rest
      pushedMarkSig = markSig();
      panelCurrent = true;
      kind = rectPushes != pushes0 ? STEP_RECTS : STEP_NONE;
    }
  }
  uint32_t us = (uint32_t)(esp_timer_get_time() - t0);
  if (stepSnapEnabled && kind != STEP_FULL && kind != STEP_SNAP && us > CYD_STEP_SNAP_MS * 1000u &&
      (anyBusy(now) || flashBusy())) {
    if (!stepSnapLogged) {
      stepSnapLogged = true;
      Serial.printf("tween: a step took %lu us (> %u ms), snapped\n", (unsigned long)us, CYD_STEP_SNAP_MS);
    }
    animFinish(true);
    kind = STEP_SNAP;
    us = (uint32_t)(esp_timer_get_time() - t0);
  }
  lastStepKind = kind;
  lastStepUs = us;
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
  ledSetMode(CYD_LED_OFF, false);
  panelDirty();
  tft.fillScreen(COL_BG);
  tft.setTextDatum(MC_DATUM);
  tft.setTextColor(COL_CRIT, COL_BG);
  tft.drawString("FACTORY RESET", scrW / 2, scrH / 2 - 10, 4);
  delay(800);
  ESP.restart();
}

void drawResetCountdown(int secsLeft) {
  panelDirty();  // drawn straight to the panel, over the last sprite frame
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
  // Dim blue marks setup mode without claiming "connected + nominal" (a ledTick mode, §5).
  ledSetMode(CYD_LED_PORTAL, false);
  Serial.printf("portal up: ap=%s url=http://%s/\n", apName, WiFi.softAPIP().toString().c_str());
}

// ---- OTA --------------------------------------------------------------------

// An OTA that failed after it took the panel (ArduinoOTA, or a web update that started its transfer): one
// FONT2 `warn` line, OTA FAILED and a short reason. It no longer blocks (Fable carry-forward 5): the line is
// a timed overlay, and the loop restores the usage frame after OTA_FAIL_SHOW_MS (a tap or BOOT press restores
// it sooner, as any full render does). While it shows, nothing steps, rotates, paints the clock or polls. It
// never calls showLinkDown: a failed transfer says nothing about the link.
void showOtaFailed(const char *reason) {
  panelDirty();  // drawn straight to the panel
  char line[40];
  snprintf(line, sizeof(line), "OTA FAILED %s", reason);
  const int y = scrH / 2 + 35;
  tft.fillRect(0, y - 10, scrW, 20, COL_BG);
  tft.setTextDatum(MC_DATUM);
  tft.setTextColor(COL_WARN, COL_BG);
  drawFitted(tft, line, scrW / 2, y, scrW - 2 * CYD_EDGE, 2);
  Serial.printf("ota failed: %s\n", reason);
  otaFailShown = true;
  otaFailAt = millis();
}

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
    animCancel(false);  // rule 2: the tween lands; the OTA screen below overdraws the panel at once (fix 12)
    otaActive = true;
    ledSetMode(CYD_LED_OTA, quietHours);  // quiet hours keep the LED dark through OTA too (fix 4)
    linkFrameShown = false;  // the OTA screen replaces any link-lost frame, so a failed OTA must push one again
    dropSprite();
    panelDirty();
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
    // Auth and begin errors arrive before onStart: the OTA never took the panel, and a tween may be running.
    const bool took = otaActive;
    otaActive = false;
    Serial.printf("ota error %u\n", (unsigned)err);
    const char *reason = err == OTA_AUTH_ERROR      ? "auth"
                         : err == OTA_BEGIN_ERROR   ? "begin"
                         : err == OTA_CONNECT_ERROR ? "connect"
                         : err == OTA_RECEIVE_ERROR ? "receive"
                         : err == OTA_END_ERROR     ? "end"
                                                    : "ota";
    // Reported on the next poll (Fable carry-forward 5): only a transfer that took the panel, and never over a
    // result not yet delivered (a web update's, or the boot check's), except an older ArduinoOTA one. A refusal
    // before onStart (a wrong password from anywhere on the LAN) sets nothing.
    if (cydOtaErrorWritesResult(took, fwResult)) snprintf(fwResult, sizeof(fwResult), "err:ota-%s", reason);
    if (!took) return;  // refused before the OTA screen (as the web path): nothing drawn or restored
    showOtaFailed(reason);  // fix 16: the failure shows for ~3 s; the loop then restores the frame
    // C.4: a failed transfer says nothing about the link. Restore the usage LED now; the loop repaints the page
    // as it was (muted only if the link was already down) when the line has shown; the next poll judges the link.
    applyStatusLed();
    lastFrameSig = "";  // full repaint on the next poll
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
  bool took = false;  // the transfer started (the panel was handed over): a failure is shown on it
  const esp_partition_t *next = esp_ota_get_next_update_partition(nullptr);
  if (!cfgOtaPass[0]) {
    fail = "err:no-ota-password";
  } else if (!fwTagOk()) {
    fail = "err:auth";
  } else if (!next || fwOffer.size > next->size) {
    fail = "err:too-big";
  } else {
    Serial.printf("web update: v%s, %lu bytes\n", fwOffer.ver, (unsigned long)fwOffer.size);
    animCancel(true);  // rule 2: everything lands, pending tweens too, before the sprite goes
    otaActive = true;  // keeps ArduinoOTA and repaints out of the way
    ledSetMode(CYD_LED_OTA, quietHours);  // quiet hours keep the LED dark (fix 4)
    dropSprite();      // TLS + flash buffers need the heap
    took = true;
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
  applyStatusLed();
  makeSprite();
  lastFrameSig = "";  // full repaint on the next poll
  if (took) {
    // fix 16: the line shows for ~3 s without blocking; the loop then repaints the page (carry-forward 5).
    showOtaFailed(strncmp(fail, "err:", 4) == 0 ? fail + 4 : fail);
    return;
  }
  repaint();
}

// `e` is stamped while the server builds the response, so it lands just before the headers do: pair it
// with the moment GET() returned (headers in), not the start of the request, which also carries DNS, TCP
// and TLS setup. Every base is low by that poll's return trip, so the largest of the last five is the
// closest (ServerClockWindow, host-tested); fetchWith clears the window on relink.
void noteServerClock(int64_t epochMs, int64_t getEndMs) { srvBaseMs = clockWindow.add(epochMs - getEndMs); }

// The network half of a poll: GET, parse, and fold a changed frame into feeds[]. Drawing waits for
// fetchDevice, after the client (and its TLS and TCP buffers) is gone and the sprite is back.
enum FetchResult : uint8_t { FETCH_FAIL, FETCH_SAME, FETCH_NEW };

FetchResult fetchWith(NetworkClient &client, bool tls, bool &relink) {
  relink = false;
  String url = String(tls ? "https://" : "http://") + cfgHost + ":" + cfgPort + cfgPath;
  HTTPClient http;
  http.setConnectTimeout(5000);
  http.setTimeout(8000);
  if (!http.begin(client, cfgHost, cfgPort, cfgPath, tls)) {
    lastHttp = 0;
    Serial.printf("http begin failed %s\n", url.c_str());
    return FETCH_FAIL;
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
    return FETCH_FAIL;
  }
  fwResult[0] = 0;  // delivered; the server keeps it for the panel
  // A runaway body would need several live copies on ~300KB of heap — skip the
  // frame instead of reading it. (-1 = chunked/no Content-Length; those pass.)
  int bodySize = http.getSize();
  if (bodySize > MAX_PAYLOAD_BYTES) {
    Serial.printf("payload too large: %d bytes\n", bodySize);
    lastHttp = -98;
    http.end();
    return FETCH_FAIL;
  }
  String payload = http.getString();
  http.end();

  JsonDocument doc;
  if (deserializeJson(doc, payload)) {
    lastHttp = -99;
    return FETCH_FAIL;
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
  // The backlight follows a changed quiet flag in fetchDevice, after the frame is rendered (fix 4), as
  // startWake does: quiet exit never lights the pre-quiet frame.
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
  lastPayloadE = epochMs > 0 ? epochMs : 0;
  const int64_t origin = doc["do"] | (int64_t)0;
  const int64_t nextOrigin = origin > 0 ? origin : 0;
  if (nextOrigin != demoOriginMs) {
    // A new take, or the showreel ended (Day 8 fix 1): no override, grid slot or armed poll carries over.
    demoOriginMs = nextOrigin;
    pinPark = cydPinParkNone();
    demoLastSlot = 0;
    demoPollArmed = false;
  }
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
  if (sameFrame) return FETCH_SAME;
  lastFrameSig = sig;
  parseFeeds(doc);
  relink = wasDown;
  return FETCH_NEW;
}

// Whether the showreel pin may hold the page (rule 7): the demo clock, a roster to leave, and nothing over or
// instead of the page (quiet hours, the reset countdown, an OTA failure line, a dark panel).
bool pinAllowed() {
  return demoClock() && cydRosterShown(feedCount) && feedCount > 0 && !quietHours && !resetCountdown && !otaFailShown &&
         !displayAsleep();
}

bool fetchDevice() {
  // Rule 2: a running tween lands (snap + full push) before the sprite goes. A routine finish: a pending demo
  // tween keeps its start (the poll grid never lands inside one; Day 8 item 1). At the 700 ms poll cap this
  // commits a started tween, so the next tween eases from the committed target: §4's one exception to "an
  // interrupting poll tweens on from shown". A tween is 450 ms, so a capped poll only ever lands in a flash
  // or charge tail, after the reading's own tween has committed (Day 8 fix 12).
  animFinish(true);
  // The logical page before the payload (Day 8 fix 9): a payload that moves it (the selected feed gone, the
  // roster shrunk to one feed) is a page entry, followed by feed id across reorders.
  const int pageWas = animPage();
  char pageWasId[sizeof(feeds[0].id)] = "";
  if (pageWas >= 0 && pageWas < feedCount) strlcpy(pageWasId, feeds[pageWas].id, sizeof(pageWasId));
  // The full-frame sprite is freed around the poll on purpose: TLS alone wants
  // ~45KB of heap, and even plain HTTP needs room for the TCP buffers. The panel keeps its frame (nothing
  // draws on it during the fetch unless the orientation flips), so a rebuilt sprite need not be pushed.
  const bool panelKept = pushedValid;
  // The panel shows something other than the current page's last render (an overlay or a mid-tween frame),
  // with or without a sprite before the fetch (Fable carry-forward 6).
  const bool panelStale = !panelCurrent;
  const bool landWas = landscape;
  dropSprite();
  FetchResult r;
  bool relink = false;
  if (cfgTls) {
    NetworkClientSecure client;
#ifdef QUOTA_TLS_CA
    client.setCACert(QUOTA_TLS_CA);  // pin the server's root CA (PEM)
#else
    // Encrypts the link but skips server identity checks — fine for hobby use,
    // but pin QUOTA_TLS_CA if you can. (ESP32 core has no fingerprint pinning.)
    client.setInsecure();
#endif
    r = fetchWith(client, true, relink);
  } else {
    NetworkClient client;
    r = fetchWith(client, false, relink);
  }
  // Rule 1: every exit gets its sprite back, once the client is out of scope. If it fails, sprOk stays
  // false: renders go direct and retargetAll snaps, so nothing animates.
  makeSprite();
  if (panelKept && sprOk && landscape == landWas) pushedValid = true;
  if (r == FETCH_FAIL) return false;  // the caller's showLinkDown draws (or rebuilds) the link-lost frame
  // Under the reset countdown the model and the tracks update, but nothing paints over the overlay; releasing
  // or cancelling the countdown repaints (fix 5).
  const bool paint = !displayAsleep() && !resetCountdown;
  if (r == FETCH_SAME) {
    // Rule 1: the fresh sprite is rebuilt from the samples, not pushed (fix 11). Without a sprite a render
    // goes straight to the panel, which already shows this frame: draw nothing (as Day 6) unless it was stale.
    // A pending demo tween with no sprite back (Day 8 fix 10): nothing can step it, so renderAt commits it
    // (commitAll without a sprite) and draws the target straight to the panel, once; it never stays on the old value.
    if (paint && (sprOk || panelStale || anyMoving())) renderCurrent(true);
    applyStatusLed();
    applyBacklight();
    return true;
  }
  // A changed frame: the tracks retarget, then the tween's start frame (the old marks with the new labels) is
  // rendered into the sprite and pushed only if a label or the layout changed (fix 11); the step loop
  // animates from there. Relink, no sprite, asleep, quiet hours (a wake is static, fix 4) and the countdown
  // snap. In the showreel the tween starts at do + 8000k + 1000 on the server clock (k from the payload's `e`),
  // or at once if the poll landed later; the phone starts its tween on the same instant (§4 demo clock).
  const uint32_t now = millis();
  uint32_t startAt = now;
  if (demoClock()) {
    const int64_t sn = serverNowMs();
    startAt = now + cydDemoStartDelay(cydDemoTweenStart(lastPayloadE > 0 ? lastPayloadE : sn, demoOriginMs), sn);
  }
  // Booting inside the pin window (Day 8 fix 3): the self-test enters the pinned detail page itself, rather than
  // charging the roster for the loop to cancel at once.
  if (bootSelfTest && haveGood && pinAllowed() &&
      cydPinActive(serverNowMs(), demoOriginMs, pinPark,
                   cydHoldActive(manualHold, millis(), manualHoldStart, MANUAL_HOLD_MS))) {
    screen = pageCount;
    pinActive = true;
  }
  const int pageNow = animPage();
  const bool moved = cydPageMoved(pageWas, pageWasId, pageNow, pageNow >= 0 && pageNow < feedCount ? feeds[pageNow].id : "");
  retargetAll(now, relink, !sprOk || displayAsleep() || quietHours || resetCountdown, startAt);
  if (paint && ((bootSelfTest && haveGood) || moved)) {
    bootSelfTest = false;
    if (moved) animCancel(false);  // a page change cancels (rule 2), as enterScreen does
    pageEnterRender(now);  // §4 self-test, or a payload-driven page entry: the zero frame, then the charge
  } else if (paint) {
    renderAt(true, now);  // the retarget's own `now` (carry-forward 7)
  } else {
    panelDirty();  // nothing painted (asleep, the countdown): the model changed under the panel (Day 8 fix 16)
  }
  applyStatusLed();
  applyBacklight();  // after the frame (fix 4): quiet exit lights the new frame, never the old one
  return true;
}

// Roster, each detail page, home. One feed stays pinned to its page, so the press does nothing. With the
// link lost the pages still turn, muted (cold start has no pages to turn).
void nextScreen() {
  const int next = cydNextScreen(screen, feedCount);
  if (next == screen) {
    dismissOtaFail();  // a press on a single pinned page still dismisses the OTA failure line (Day 8 fix 15)
    return;
  }
  enterScreen(next);  // rule 2 (a cancel), then the zero frame's full push and the page's charge
}

// A manual flip (tap or BOOT): park auto-rotate for MANUAL_HOLD_MS, and park the showreel pin (Day 8 fix 1).
// The park is keyed to (origin, pass): every pass whose 4-44 s window the tap or its hold touches is parked,
// so a 30 s hold never leaves a few seconds of pin, and a hold from t 40 or 50 s parks the next pass too. A tap
// before 4 s whose hold ends before 4 s parks nothing. The loop's cydPinParkHeld covers a hold that is still
// running when a window opens; a new origin clears the park (fetchWith).
void noteManualFlip(uint32_t now) {
  manualHold = true;
  manualHoldStart = now;
  lastCycleMs = now;
  if (demoClock()) pinPark = cydPinParkTap(pinPark, serverNowMs(), demoOriginMs, MANUAL_HOLD_MS);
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
  if (!haveGood) {
    dismissOtaFail();  // no pages to turn yet, but the tap still clears the OTA failure line (Day 8 fix 15)
    return;
  }
  noteManualFlip(now);
  nextScreen();
  Serial.printf("touch: screen=%d\n", screen);
}

#ifdef CYD_BENCH
// ---- CYD_BENCH (env cyd-bench) -------------------------------------------------------------
// §4 step cost on the real panel, with synthetic feeds and no Wi-Fi. Each tween case renders the start frame
// the way fetchDevice does (rebuilt, pushed only if a label changed), then runs the loop's sampler until the
// tween settles, timing every whole step with esp_timer_get_time (commit, sample, draw, push, and any full
// render). The runtime 50 ms snap is off, so a slow step is reported rather than hidden. Per case:
//   anim  the worst step that is not a rule 5 full push: the §4 33/50 ms gate;
//   full  the worst step of any kind (a rule 5 full push at commit is ~46 ms of SPI alone at 27 MHz);
//   steps / pushed  every step, and the steps that pushed something.
// A case that snaps, ends early, times out, takes no steps or has no sprite is INVALID, never a green 0 us.
// The flash cases are real tweens with up-crossings, run on through the engine's own flash (Day 8: marks and
// L-brackets through four 60 ms phases, text, off, text, level, 450-690 ms after the start); "flash P 4" and
// "flash L 8" cross twice at once. A flash case is INVALID unless every expected feed flashed through all its
// roles, every phase edge pushed a rect, and the shared brackets showed the worst level, then `line`. The charge
// cases are page entries: the zero frame's full push (untimed, as a poll's start frame), then the charge's
// steps; INVALID unless the zero frame went out whole, the roster digits held, and the last row landed. A charge
// this build makes static is skipped. Every case starts from animCancel. A build for measuring, not for the wall.
uint8_t benchLevel(int pct) { return pct >= 90 ? 2 : (pct >= 70 ? 1 : 0); }

// n feeds, each with a 5H window at pcts[i] (the dial window: a tie at 0 goes to the first) and a W at half
// of it, so the other-window bars ease too (fix 7) and their dirty rects are in the measured steps.
void benchSet(int n, const int *pcts) {
  feedCount = n;
  for (int i = 0; i < n; i++) {
    FeedData &f = feeds[i];
    memset(&f, 0, sizeof(f));
    snprintf(f.id, sizeof(f.id), "bench-%d", i);
    snprintf(f.name, sizeof(f.name), "FEED %d", i + 1);
    strlcpy(f.unit, "pct", sizeof(f.unit));
    f.wa = 70;
    f.ca = 90;
    f.worst = pcts[i];
    f.lv = benchLevel(pcts[i]);
    f.nWins = 2;
    f.w[0] = {{'5', 'H', 0, 0}, pcts[i], 100, pcts[i], benchLevel(pcts[i]), 120, {0}};
    const int half = pcts[i] / 2;
    f.w[1] = {{'W', 0, 0, 0}, half, 100, half, benchLevel(half), 4000, {0}};
  }
}

struct BenchResult {
  uint32_t animUs, fullUs, steps, pushed;
  const char *invalid;  // nullptr = a valid measurement, else why not
  bool skipped;         // not run by this build's settings (reported, not counted as invalid)
};

void benchNote(BenchResult &r, uint32_t us, bool full, bool pushed) {
  r.steps++;
  if (pushed) r.pushed++;
  if (!full && us > r.animUs) r.animUs = us;
  if (us > r.fullUs) r.fullUs = us;
}

// The static start state: n feeds at pcts on screen scr, rendered and pushed in full. False without a sprite.
bool benchStart(int n, int scr, bool land, const int *pcts) {
  animCancel(false);  // a clean start: nothing from the last case moving, flashing or charging (Day 8 fix 13)
  applyOrientation(land);
  makeSprite();
  if (!sprOk) return false;
  for (int i = 0; i < MAX_FEEDS; i++) tracks[i].valid = false;
  benchSet(n, pcts);
  screen = scr;
  const uint32_t now = millis();
  retargetAll(now, false, true, now);
  renderCurrent();
  return true;
}

// The flash a case must show (Day 8 fix 13): the feeds expected to cross up (mask) and the worst level they
// reach, which the shared brackets must show in the LEVEL phase before they end in `line`.
struct BenchFlash {
  uint32_t mask;
  uint8_t level;
};

// The flash roles of the expected feeds, 4 bits a feed (0 = not flashing): a change is a phase edge.
uint32_t benchRoleSig(uint32_t mask) {
  uint32_t sig = 0;
  for (int i = 0; i < feedCount; i++)
    if ((mask & (1u << i)) && flashOn[i]) sig |= (uint32_t)(flashRole[i] + 1) << (4 * i);
  return sig;
}

// The loop's own sampler (animGate) from `now` until nothing needs a step: tween, flash or charge. A case that
// snaps, times out, takes no steps, or ends before minRunMs is INVALID. With a flash expected (fl.mask != 0)
// it is also INVALID unless every expected feed flashed through text, off and level, every phase edge pushed
// something, and the brackets showed the worst expected level in the LEVEL phase and ended in `line`.
void benchSteps(BenchResult &r, uint32_t now, uint32_t minRunMs, const BenchFlash &fl) {
  lastStepMs = now;
  bool snapped = false, unpushed = false, levelSeen = false, levelWrong = false;
  uint8_t roles[MAX_FEEDS] = {0};  // per feed: a bit per role seen
  uint32_t sig = benchRoleSig(fl.mask);
  while (animNeedsStep() && millis() - now < 2000) {
    const uint32_t t = millis();
    if (animGate(t)) {
      lastStepMs = t;
      animStep(t);
      if (lastStepKind == STEP_SNAP) snapped = true;
      benchNote(r, lastStepUs, lastStepKind == STEP_FULL, lastStepKind != STEP_NONE);
      if (fl.mask) {
        const uint32_t s = benchRoleSig(fl.mask);
        if (s != sig && lastStepKind == STEP_NONE) unpushed = true;
        sig = s;
        bool inLevel = false;
        for (int i = 0; i < feedCount; i++) {
          if (!(fl.mask & (1u << i)) || !flashOn[i]) continue;
          roles[i] |= (uint8_t)(1u << flashRole[i]);
          if (flashRole[i] == CYD_FLASH_LEVEL) inLevel = true;
        }
        bool anyTextOff = false;
        for (int i = 0; i < feedCount; i++)
          if ((fl.mask & (1u << i)) && flashOn[i] && (flashRole[i] == CYD_FLASH_TEXT || flashRole[i] == CYD_FLASH_OFF))
            anyTextOff = true;
        if (inLevel && !anyTextOff) {
          if (drawnBracketCol == levelColor(fl.level)) levelSeen = true;
          else levelWrong = true;
        }
      }
    }
    delay(1);
  }
  const uint32_t ran = millis() - now;
  bool allRoles = true;
  const uint8_t want = (1u << CYD_FLASH_TEXT) | (1u << CYD_FLASH_OFF) | (1u << CYD_FLASH_LEVEL);
  for (int i = 0; i < feedCount; i++)
    if ((fl.mask & (1u << i)) && (roles[i] & want) != want) allRoles = false;
  if (snapped) r.invalid = "snapped";
  else if (animNeedsStep()) r.invalid = "timeout";
  else if (r.steps == 0) r.invalid = "no steps";
  else if (fl.mask && !allRoles) r.invalid = "flash roles";
  else if (fl.mask && unpushed) r.invalid = "phase unpushed";
  else if (fl.mask && (!levelSeen || levelWrong)) r.invalid = "bracket level";
  else if (fl.mask && drawnBracketCol != COL_LINE) r.invalid = "bracket end";
  else if (ran < minRunMs) r.invalid = "ended early";
}

// A tween from `from` to `to`, its start frame rendered as fetchDevice draws it. A flash case's `to` makes
// up-crossings, so the run goes on through the real on-screen flash (450-690 ms: marks and brackets). The
// expected flashes are the feeds whose level rises (benchSet's thresholds, 70 and 90).
BenchResult benchRun(int n, int scr, bool land, const int *from, const int *to, bool wantFlash) {
  BenchResult r = {0, 0, 0, 0, nullptr, false};
  if (!benchStart(n, scr, land, from)) {
    r.invalid = "no sprite";
    return r;
  }
  BenchFlash fl = {0, 0};
  if (wantFlash) {
    const int page = scr == 0 ? -1 : scr - 1;
    for (int i = 0; i < n; i++) {
      if (page >= 0 && page != i) continue;  // only the page's own feeds flash
      if (benchLevel(to[i]) > benchLevel(from[i])) {
        fl.mask |= 1u << i;
        if (benchLevel(to[i]) > fl.level) fl.level = benchLevel(to[i]);
      }
    }
    if (!fl.mask) {
      r.invalid = "no crossing";
      return r;
    }
  }
  benchSet(n, to);
  const uint32_t now = millis();
  retargetAll(now, false, false, now);
  renderAt(true, now);  // the tween's start frame, as fetchDevice draws it
  benchSteps(r, now, wantFlash ? CYD_FLASH_END_MS : CYD_TWEEN_MS, fl);
  return r;
}

// A page entry onto screen scr at rest: the zero frame's full push (not a step), then the charge's steps.
// Cases this build makes static (CYD_ROSTER_CHARGE 0, a sampler over 33 ms, or a snap switch) are skipped, not
// failed. A run is INVALID unless the zero frame went out as one full push with every charged mark at 0, the
// roster digits stayed put (no digit box redrawn), and every charged row, the last included, landed on its value.
BenchResult benchCharge(int n, int scr, bool land, const int *pcts) {
  BenchResult r = {0, 0, 0, 0, nullptr, false};
  if (!benchStart(n, scr, land, pcts)) {
    r.invalid = "no sprite";
    return r;
  }
  const bool roster = animPage() == -1;
  if (!cydEntryChargeOn(roster, CYD_ROSTER_CHARGE, CYD_STEP_MS, CYD_SNAP_DIAL, CYD_SNAP_ROSTER)) {
    r.invalid = "charge off";
    r.skipped = true;
    return r;
  }
  const uint32_t full0 = fullPushes;
  if (!pageEnterRender(millis())) {
    r.invalid = "no charge";
    return r;
  }
  uint32_t charged = 0;
  bool zeroOk = fullPushes == full0 + 1;
  for (int i = 0; i < feedCount; i++) {
    if (chargeKind[i] == CHARGE_NONE) continue;
    charged |= 1u << i;
    if (drawn[i].shown != 0.0f) zeroOk = false;
  }
  const uint32_t digits0 = digitRedraws;
  const uint32_t runMs = roster ? cydChargeRowEnd(cydChargeRow(n - 1, land, n)) : CYD_TWEEN_MS;
  benchSteps(r, lastStepMs, runMs, BenchFlash{0, 0});  // from the zero frame's own `t` (pageEnterRender)
  if (r.invalid) return r;
  bool landed = charged != 0;
  for (int i = 0; i < feedCount; i++)
    if ((charged & (1u << i)) &&
        (tracks[i].moving || chargeKind[i] != CHARGE_NONE || drawn[i].shown != tracks[i].to))
      landed = false;
  if (!zeroOk) r.invalid = "zero frame";
  else if (roster && digitRedraws != digits0) r.invalid = "digits moved";
  else if (!landed) r.invalid = "not landed";
  return r;
}

void runBench() {
  linkUp = true;
  haveGood = true;
  stepSnapEnabled = false;  // fix 13: a slow step is measured, not snapped away
  struct Case {
    const char *name;
    int n, scr;
    bool land;
    int from[MAX_FEEDS], to[MAX_FEEDS];
    uint8_t kind;  // BENCH_TWEEN, BENCH_FLASH (a tween with up-crossings, run through its flash), BENCH_CHARGE
  };
#define BENCH_TWEEN 0
#define BENCH_FLASH 1
#define BENCH_CHARGE 2  // a page entry onto `scr` at `from`: `to` is unused
  static const Case cases[] = {
      {"dial P 0>100", 2, 1, false, {0, 40}, {100, 40}, BENCH_TWEEN},
      {"dial P 100>0", 2, 1, false, {100, 40}, {0, 40}, BENCH_TWEEN},
      {"dial L 0>100", 2, 1, true, {0, 40}, {100, 40}, BENCH_TWEEN},
      {"dial L 100>0", 2, 1, true, {100, 40}, {0, 40}, BENCH_TWEEN},
      {"roster P 2", 2, 0, false, {10, 20}, {85, 95}, BENCH_TWEEN},  // the largest digits, two bar lines a feed
      {"roster P 4", 4, 0, false, {10, 20, 30, 40}, {85, 75, 95, 60}, BENCH_TWEEN},
      {"roster P 8", 8, 0, false, {10, 20, 30, 40, 50, 60, 5, 15}, {85, 75, 95, 60, 20, 99, 45, 70}, BENCH_TWEEN},
      {"roster L 4", 4, 0, true, {10, 20, 30, 40}, {85, 75, 95, 60}, BENCH_TWEEN},
      {"roster L 8", 8, 0, true, {10, 20, 30, 40, 50, 60, 5, 15}, {85, 75, 95, 60, 20, 99, 45, 70}, BENCH_TWEEN},
      // Two simultaneous up-crossings (warn and crit), so two flashes share every phase step.
      {"flash P 4", 4, 0, false, {60, 85, 30, 40}, {80, 95, 30, 40}, BENCH_FLASH},
      {"flash L 8", 8, 0, true, {60, 85, 30, 40, 50, 20, 10, 5}, {80, 95, 30, 40, 50, 20, 10, 5}, BENCH_FLASH},
      {"flash dial P", 2, 1, false, {84, 40}, {93, 40}, BENCH_FLASH},  // the showreel's crossing, 84 > 93
      {"charge ros P8", 8, 0, false, {85, 75, 95, 60, 20, 99, 45, 70}, {0}, BENCH_CHARGE},
      {"charge dial L", 2, 1, true, {95, 40}, {0}, BENCH_CHARGE},
  };
  const int nc = sizeof(cases) / sizeof(cases[0]);
  BenchResult res[nc];
  Serial.printf("CYD_BENCH: step %u ms, runtime snap off, roster charge %d, snap switches %d/%d/%d\n", CYD_STEP_MS,
                CYD_ROSTER_CHARGE, CYD_SNAP_DIAL, CYD_SNAP_ROSTER, CYD_SNAP_FLASH);
  uint32_t worstAnim = 0, worstFull = 0;
  int invalid = 0;
  for (int c = 0; c < nc; c++) {
    const Case &k = cases[c];
    res[c] = k.kind == BENCH_CHARGE ? benchCharge(k.n, k.scr, k.land, k.from)
                                    : benchRun(k.n, k.scr, k.land, k.from, k.to, k.kind == BENCH_FLASH);
    const BenchResult &r = res[c];
    if (r.skipped) {
    } else if (r.invalid) {
      invalid++;
    } else {
      if (r.animUs > worstAnim) worstAnim = r.animUs;
      if (r.fullUs > worstFull) worstFull = r.fullUs;
    }
    Serial.printf("CYD_BENCH %-13s anim %6lu us, full %6lu us, %lu steps, %lu pushed, %s%s\n", k.name,
                  (unsigned long)r.animUs, (unsigned long)r.fullUs, (unsigned long)r.steps, (unsigned long)r.pushed,
                  r.skipped ? "skipped: " : (r.invalid ? "INVALID: " : "ok"), r.invalid ? r.invalid : "");
    delay(400);
  }
  // The gate (spec §4 frame budget): the anim maximum against CYD_STEP_MS. Rule 5 full pushes are reported only.
  const bool within = invalid == 0 && worstAnim <= CYD_STEP_MS * 1000u;
  Serial.printf("CYD_BENCH anim max %lu us (%s %u ms), full max %lu us (reported, not gated), %d invalid\n",
                (unsigned long)worstAnim, within ? "within" : (invalid ? "UNPROVEN" : "OVER"), CYD_STEP_MS,
                (unsigned long)worstFull, invalid);
  applyOrientation(false);
  dropSprite();
  tft.fillScreen(COL_BG);
  tft.setTextDatum(TL_DATUM);
  tft.setTextColor(COL_TEXT, COL_BG);
  tft.drawString("CYD_BENCH us: anim / full", 4, 6, 2);
  for (int c = 0; c < nc; c++) {
    const BenchResult &r = res[c];
    char line[48];
    if (r.skipped) snprintf(line, sizeof(line), "%-13s skipped", cases[c].name);
    else if (r.invalid) snprintf(line, sizeof(line), "%-13s INVALID %s", cases[c].name, r.invalid);
    else snprintf(line, sizeof(line), "%-13s %6lu %6lu", cases[c].name, (unsigned long)r.animUs, (unsigned long)r.fullUs);
    const bool good = r.skipped || (!r.invalid && r.animUs <= CYD_STEP_MS * 1000u);
    tft.setTextColor(r.skipped ? COL_LINE : (good ? COL_GREEN : COL_CRIT), COL_BG);
    tft.drawString(line, 4, 28 + c * 18, 2);  // 14 cases at 18 px fit the 320 px portrait panel
  }
  char line[48];
  snprintf(line, sizeof(line), "anim %lu / full %lu (gate %u ms)", (unsigned long)worstAnim, (unsigned long)worstFull,
           CYD_STEP_MS);
  tft.setTextColor(within ? COL_TEXT : COL_CRIT, COL_BG);
  tft.drawString(line, 4, 28 + nc * 18 + 6, 2);
  for (;;) delay(1000);
}
#endif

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
  clearStatusLed();  // dark until ledTick starts the boot lamp test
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
  // Direct writes before the timer starts (setup only): the backlight at its target, so the panel never
  // drops dark between attachPwm and the first tick. From here on only ledTick calls ledcWrite.
  {
    const uint16_t duty = cydBacklightDuty12(ledWant.blLevel);
#if TFT_BACKLIGHT_ON == LOW
    writePwm(TFT_BL, CYD_PWM_MAX - duty);
#else
    writePwm(TFT_BL, duty);
#endif
  }
  ledSetMode(CYD_LED_BOOT, false);  // lamp test (R, G, B), then dark while joining
  ledTimerStart();

#ifdef CYD_BENCH
  runBench();  // never returns
#endif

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
  bootSelfTest = true;  // §4 self-test: the boot poll only; no data at boot means no self-test, ever
  if (!fetchDevice()) showHttpDown();
  bootSelfTest = false;
  lastPoll = millis();
  lastCycleMs = millis();
}

// The next showreel poll on the server's grid (do + 8000k + 150, strictly after now and the last slot).
void scheduleDemoPoll() {
  const int64_t sn = serverNowMs();
  const int64_t slot = cydDemoNextPoll(sn, demoOriginMs, demoLastSlot);
  demoLastSlot = slot;
  demoPollAtMs = millis() + cydDemoWaitMs(slot, sn);
  demoPollArmed = true;
}

void loop() {
  uint32_t nowMs = millis();
  fwRollbackDeadline();
  // The backlight ramp and the RGB LED run in ledTick (a 20 ms esp_timer); the loop only publishes targets.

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

  // An OTA failure line has shown long enough: restore the usage frame (Fable carry-forward 5).
  if (otaFailShown && millis() - otaFailAt >= OTA_FAIL_SHOW_MS) {
    otaFailShown = false;
    lastFrameSig = "";
    if (!displayAsleep() && !resetCountdown) repaint();
  }

  // C.2: the quiet-hours wake window expiring (or quiet hours ending) is judged before BOOT and touch, so
  // an input in this pass meets the panel's real state: a press just after the 30 s wakes the dark panel
  // instead of turning its page. millis(), not nowMs: a wake started earlier in this pass has a start after
  // nowMs.
  if (wakeActive && (!quietHours || cydWakeOver(millis(), wakeStartMs))) {
    if (quietHours) animCancel(true);  // rule 2: quiet entry, the tween lands before the panel fades
    wakeActive = false;
  }
  {
    const bool asleep = displayAsleep();
    if (asleep != wasAsleep) {
      wasAsleep = asleep;
      applyBacklight();
    }
  }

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
        animCancel(true);  // rule 2: the tween lands before the countdown box covers the frame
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
        // A manual flip parks auto-rotate (and the showreel pin) so the screen doesn't jump away.
        noteManualFlip(nowMs);
        nextScreen();
      }
    }
  }
  lastBoot = boot;

  // The manual hold is judged once per pass, unconditionally, after input and on a fresh clock (fix 2): a flag
  // set while auto-rotate was off still expires on time, and a stamp from handleTouch(millis()) is never ahead.
  const bool held = cydHoldActive(manualHold, millis(), manualHoldStart, MANUAL_HOLD_MS);

  // Buffer rule 7: in the showreel the first feed's detail page holds from story t 4 s to 44 s, t = (e_now -
  // do) mod 64 s on the server clock, so both screens show the climbing feed's dial for its flashes (t 8 and
  // 24 s). Entering it is a page entry (a charge). It applies with auto-rotate on or off; a manual hold or a
  // parked pass (noteManualFlip) keeps it off. At its end the 7 s cycle resumes from that moment.
  // The park is keyed to (origin, pass) (Day 8 fix 1): a hold still running when a pass's window opens parks
  // that pass too, so a hold from t 40 or 50 s never snaps the pin in mid-window after the flash.
  // The pin's natural end, t = 44 s, enters the roster as a page entry (a roster charge) and the 7 s cycle
  // resumes from there, so every 64 s loop shows the roster (Day 8 fix 2). An end by a tap (the page is the
  // tap's), or by the pin losing its preconditions (quiet, link, OTA line, asleep), keeps the page.
  {
    if (demoClock()) pinPark = cydPinParkHeld(pinPark, serverNowMs(), demoOriginMs, held);
    const bool pinOk = pinAllowed();
    const bool pinNow = pinOk && cydPinActive(serverNowMs(), demoOriginMs, pinPark, held);
    if (pinNow && screen != pageCount) enterScreen(pageCount);
    if (pinActive && !pinNow) {
      if (pinOk && !held && screen != 0) enterScreen(0);
      lastCycleMs = nowMs;
    }
    pinActive = pinNow;
  }

  // Auto-rotate only on a live link (a link-lost frame is pushed once), never for a single pinned feed, and
  // never in quiet hours (a wake is a static render), never over the reset countdown overlay (fix 5) or an OTA
  // failure line, and never while the showreel pin holds the page. Each turn is a page entry (a charge).
  if (autoCycle && linkUp && !quietHours && !resetCountdown && !otaFailShown && !pinActive &&
      cydRosterShown(feedCount) && feedCount > 0 && !held && nowMs - lastCycleMs >= CYCLE_MS) {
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
    if (!displayAsleep() && !resetCountdown && !otaFailShown) paintClock();
  }

  // A wake or quiet hours ending in this pass (BOOT, touch, or the poll's dim flag) still ramps the backlight.
  {
    const bool asleep = displayAsleep();
    if (asleep != wasAsleep) {
      wasAsleep = asleep;
      applyBacklight();
    }
  }

  // §4 sampler: a step every CYD_STEP_MS while anything moves (a pending demo tween included, so its start is
  // met) or flashes, and on any pass where a track reached its 450 ms commit or the 700 ms deadline (fix 6) or
  // a flash phase turns, not only on the 33 ms gate.
  if (animGate(millis())) {
    lastStepMs = millis();
    animStep(lastStepMs);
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

  // §4 demo clock: in the showreel, polls land on the server's grid at do + 8000k + 150, so each step's frame is
  // in hand 850 ms before its tween starts; outside it (or before the clock syncs), the plain interval.
  const bool grid = demoClock();
  if (!grid) {
    demoPollArmed = false;
    demoLastSlot = 0;
  } else if (!demoPollArmed) {
    scheduleDemoPoll();
  }
  // Rule 3: a due poll waits for a running tween or flash, at most CYD_POLL_DEFER_MS (fetchDevice then snaps it).
  if (!pollDue && (grid ? (int32_t)(nowMs - demoPollAtMs) >= 0 : nowMs - lastPoll >= pollMs)) {
    pollDue = true;
    pollDueMs = grid ? demoPollAtMs : lastPoll + pollMs;  // the poll's real due time, not this pass (fix 6)
  }
  if (pollDue && !otaFailShown && (!animBusy() || millis() - pollDueMs >= CYD_POLL_DEFER_MS)) {
    pollDue = false;
    lastPoll = nowMs;
    if (WiFi.status() != WL_CONNECTED) {
      WiFi.reconnect();
      showLinkDown("wifi dropped");
    } else if (!fetchDevice()) {
      showHttpDown();
    } else if (fwOffer.pending && !resetCountdown) {
      runWebUpdate();
    }
    if (demoClock()) scheduleDemoPoll();  // the next slot, from this poll's fresh clock
    else demoPollArmed = false;
  }
}
