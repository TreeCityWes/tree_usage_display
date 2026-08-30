#include <Arduino.h>
#include <math.h>
#include <WiFi.h>
#include <NetworkClient.h>
#include <HTTPClient.h>
#include <ArduinoJson.h>
#include <TFT_eSPI.h>

#if __has_include("secrets.h")
#include "secrets.h"
#else
#define WIFI_SSID "your-ssid"
#define WIFI_PASS "your-password"
#define QUOTA_HOST "192.168.1.50"
#define QUOTA_PORT 43127
#define QUOTA_PATH "/api/device"
#endif

// Cheap Yellow Display twin of the LimitRig LCD (landscape 320x240).
// P3 amber — keep these RGB values in lockstep with src/lib/theme.ts.

#define C565(r, g, b) (((r & 0xF8) << 8) | ((g & 0xFC) << 3) | (b >> 3))
#define COL_BG C565(20, 12, 4)
#define COL_PANEL C565(42, 28, 12)
#define COL_DIM C565(138, 104, 64)
#define COL_PHOS C565(255, 200, 87)
#define COL_TEXT C565(255, 224, 176)
#define COL_LINE C565(74, 50, 20)
#define COL_WARN C565(255, 140, 66)
#define COL_CRIT C565(255, 77, 58)

TFT_eSPI tft;
TFT_eSprite spr = TFT_eSprite(&tft);
bool sprOk = false;
uint32_t pollMs = 8000;
uint32_t lastPoll = 0;
int8_t lastBoot = HIGH;
uint32_t bootDownMs = 0;
bool bootFired = false;

String lastFrameSig;
char lastClock[12] = "";
int lastHttp = 0;

void dropSprite() {
  if (!sprOk) return;
  spr.deleteSprite();
  sprOk = false;
}

void makeSprite() {
  if (sprOk) return;
  spr.setColorDepth(16);
  spr.createSprite(320, 240);
  sprOk = spr.getPointer() != nullptr;
}

uint16_t levelColor(const char *lv) {
  if (lv && strcmp(lv, "crit") == 0) return COL_CRIT;
  if (lv && strcmp(lv, "warn") == 0) return COL_WARN;
  return COL_PHOS;
}

template <typename D>
void drawHeader(D &dev, const char *clock, const char *link) {
  dev.fillRect(0, 0, 320, 22, COL_BG);
  dev.setTextDatum(TL_DATUM);
  dev.setTextColor(COL_PHOS, COL_BG);
  dev.drawString("LIMITRIG", 6, 6, 2);
  dev.setTextDatum(TC_DATUM);
  dev.setTextColor(COL_TEXT, COL_BG);
  dev.drawString(clock, 160, 6, 2);
  dev.setTextDatum(TR_DATUM);
  uint16_t c = strcmp(link, "LINK") == 0 ? COL_PHOS : COL_CRIT;
  dev.setTextColor(c, COL_BG);
  dev.drawString(link, 314, 6, 2);
  dev.drawFastHLine(0, 22, 320, COL_LINE);
}

template <typename D>
void drawMeter(D &dev, int cx, int cy, int r, int pct, uint16_t col) {
  dev.drawCircle(cx, cy, r, COL_PANEL);
  dev.drawCircle(cx, cy, r - 5, COL_PANEL);
  int steps = constrain(pct, 0, 100) * 36 / 100;
  for (int i = 0; i < steps; i++) {
    float a = (i * 10 - 90) * 0.0174533f;
    int x0 = cx + (int)((r - 1) * cosf(a));
    int y0 = cy + (int)((r - 1) * sinf(a));
    int x1 = cx + (int)((r - 5) * cosf(a));
    int y1 = cy + (int)((r - 5) * sinf(a));
    dev.drawLine(x0, y0, x1, y1, col);
  }
}

template <typename D>
void drawGauge(D &dev, int cx, int cy, int used, int limit, int pct, const char *key, uint16_t col) {
  drawMeter(dev, cx, cy, 28, pct, col);
  dev.setTextDatum(MC_DATUM);
  dev.setTextColor(col, COL_BG);
  dev.drawString(key, cx, cy - 8, 1);
  char buf[8];
  snprintf(buf, sizeof(buf), "%d", constrain(pct, 0, 999));
  dev.drawString(buf, cx, cy + 6, 2);
  dev.setTextDatum(TC_DATUM);
  dev.setTextColor(COL_DIM, COL_BG);
  char frac[24];
  snprintf(frac, sizeof(frac), "%d/%d", used, limit);
  dev.drawString(frac, cx, cy + 34, 1);
}

template <typename D>
void drawLinkDown(D &dev, const char *msg) {
  dev.fillScreen(COL_BG);
  drawHeader(dev, "--:--:--", "DOWN");
  dev.setTextDatum(MC_DATUM);
  dev.setTextColor(COL_CRIT, COL_BG);
  dev.drawString("LINK DOWN", 160, 100, 4);
  dev.setTextColor(COL_DIM, COL_BG);
  dev.drawString(msg, 160, 140, 2);
}

// Whole-frame presenters: sprite blit when available, direct draws if alloc failed
void showLinkDown(const char *msg) {
  lastFrameSig = "";
  lastClock[0] = 0;
  if (sprOk) {
    drawLinkDown(spr, msg);
    spr.pushSprite(0, 0);
  } else {
    drawLinkDown(tft, msg);
  }
}

void showHttpDown() {
  char msg[16];
  snprintf(msg, sizeof(msg), "http %d", lastHttp);
  showLinkDown(msg);
}

template <typename D>
void renderPayload(D &dev, JsonDocument &doc) {
  dev.fillScreen(COL_BG);
  const char *clock = doc["t"] | "--:--:--";
  drawHeader(dev, clock, "LINK");

  JsonObjectConst hero = doc["h"].as<JsonObjectConst>();
  if (hero.isNull()) {
    dev.setTextDatum(MC_DATUM);
    dev.setTextColor(COL_WARN, COL_BG);
    dev.drawString("NO FEEDS", 160, 110, 4);
    dev.setTextColor(COL_DIM, COL_BG);
    dev.drawString("Add a feed on the bench", 160, 150, 2);
    return;
  }

  dev.setTextDatum(TL_DATUM);
  dev.setTextColor(COL_PHOS, COL_BG);
  dev.drawString(hero["n"] | "FEED", 8, 28, 2);
  dev.setTextColor(COL_DIM, COL_BG);
  String sub = String(hero["u"] | "units") + " H/D/W CAP";
  sub.toUpperCase();
  dev.drawString(sub, 8, 46, 1);

  dev.setTextDatum(TR_DATUM);
  bool autoFocus = doc["auto"] | true;
  dev.drawString(autoFocus ? "AUTO WORST" : "LOCKED", 312, 30, 1);

  JsonArrayConst windows = hero["w"].as<JsonArrayConst>();
  const int xs[3] = {56, 160, 264};
  int i = 0;
  for (JsonObjectConst w : windows) {
    if (i >= 3) break;
    drawGauge(dev, xs[i], 108, w["u"] | 0, w["l"] | 1, w["p"] | 0, w["k"] | "?", levelColor(w["lv"] | "ok"));
    i++;
  }

  dev.drawFastHLine(0, 166, 320, COL_LINE);
  JsonArrayConst strip = doc["s"].as<JsonArrayConst>();
  int col = 0;
  for (JsonObjectConst s : strip) {
    if (col >= 3) break;
    int x = 4 + col * 106;
    int p = s["p"] | 0;
    uint16_t c = levelColor(s["lv"] | "ok");
    dev.setTextDatum(TL_DATUM);
    dev.setTextColor(COL_TEXT, COL_BG);
    dev.drawString(s["n"] | "FEED", x, 172, 1);
    dev.setTextDatum(TR_DATUM);
    dev.setTextColor(c, COL_BG);
    char pct[8];
    snprintf(pct, sizeof(pct), "%d%%", p);
    dev.drawString(pct, x + 100, 172, 1);
    dev.fillRect(x, 188, 100, 6, COL_PANEL);
    int bar = constrain(p, 0, 100);
    dev.fillRect(x, 188, bar, 6, c);
    col++;
  }

  dev.drawFastHLine(0, 218, 320, COL_LINE);
  int interval = doc["i"] | 8000;
  int alerts = doc["a"] | 0;
  int feeds = col + 1;
  dev.setTextDatum(TL_DATUM);
  dev.setTextColor(COL_DIM, COL_BG);
  char footer[48];
  snprintf(footer, sizeof(footer), "POLL %dS", interval / 1000);
  dev.drawString(footer, 6, 224, 1);
  dev.setTextDatum(TC_DATUM);
  snprintf(footer, sizeof(footer), "%d FEEDS", feeds);
  dev.drawString(footer, 160, 224, 1);
  dev.setTextDatum(TR_DATUM);
  if (alerts > 0) {
    dev.setTextColor(COL_WARN, COL_BG);
    snprintf(footer, sizeof(footer), "ALERT %d", alerts);
  } else {
    dev.setTextColor(COL_DIM, COL_BG);
    snprintf(footer, sizeof(footer), "NOMINAL");
  }
  dev.drawString(footer, 314, 224, 1);
}

void showPayload(JsonDocument &doc) {
  if (sprOk) {
    renderPayload(spr, doc);
    spr.pushSprite(0, 0);
  } else {
    renderPayload(tft, doc);
  }
}

void paintClock(const char *clock) {
  if (!clock || !strcmp(clock, lastClock)) return;
  strncpy(lastClock, clock, sizeof(lastClock) - 1);
  lastClock[sizeof(lastClock) - 1] = 0;
  tft.fillRect(110, 0, 100, 22, COL_BG);
  tft.setTextDatum(TC_DATUM);
  tft.setTextColor(COL_TEXT, COL_BG);
  tft.drawString(clock, 160, 6, 2);
}

bool fetchDevice() {
  dropSprite();
  String url = String("http://") + QUOTA_HOST + ":" + QUOTA_PORT + QUOTA_PATH;
  NetworkClient client;
  HTTPClient http;
  http.setConnectTimeout(5000);
  http.setTimeout(8000);
  if (!http.begin(client, QUOTA_HOST, (uint16_t)QUOTA_PORT, QUOTA_PATH, false)) {
    lastHttp = 0;
    Serial.printf("http begin failed %s\n", url.c_str());
    return false;
  }
  lastHttp = http.GET();
  Serial.printf("GET %s -> %d\n", url.c_str(), lastHttp);
  if (lastHttp != 200) {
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

  pollMs = doc["i"] | 8000;
  pollMs = constrain((int)pollMs, 5000, 10000);

  char clock[12];
  strncpy(clock, doc["t"] | "--:--:--", sizeof(clock) - 1);
  clock[sizeof(clock) - 1] = 0;
  doc.remove("t");
  String sig;
  serializeJson(doc, sig);
  doc["t"] = clock;

  if (sig == lastFrameSig) {
    makeSprite();
    paintClock(clock);
    return true;
  }
  lastFrameSig = sig;
  strncpy(lastClock, clock, sizeof(lastClock) - 1);
  lastClock[sizeof(lastClock) - 1] = 0;
  makeSprite();
  showPayload(doc);
  return true;
}

void cycleHero() {
  dropSprite();
  NetworkClient client;
  HTTPClient http;
  if (!http.begin(client, QUOTA_HOST, (uint16_t)QUOTA_PORT, "/api/settings", false)) return;
  http.addHeader("Content-Type", "application/json");
#ifdef QUOTA_TOKEN
  http.addHeader("X-Quota-Token", QUOTA_TOKEN);
#endif
  http.sendRequest("PATCH", "{\"cycle\":true}");
  http.end();
}

void setup() {
  Serial.begin(115200);
  pinMode(0, INPUT_PULLUP);
  pinMode(TFT_BL, OUTPUT);
  digitalWrite(TFT_BL, HIGH);
  // RGB LED is active-low on this family; hold it off so it doesn't strobe the 3V3 rail.
  pinMode(4, OUTPUT);
  pinMode(16, OUTPUT);
  pinMode(17, OUTPUT);
  digitalWrite(4, HIGH);
  digitalWrite(16, HIGH);
  digitalWrite(17, HIGH);

  delay(100);
  tft.init();
  tft.setRotation(1);
  // USB-C / 2-USB CYD panels are inverted and washed-out without this gamma kick.
  tft.writecommand(0x26);
  tft.writedata(2);
  delay(120);
  tft.writecommand(0x26);
  tft.writedata(1);

  tft.fillScreen(COL_BG);
  drawHeader(tft, "--:--:--", "SYNC");
  tft.setTextDatum(MC_DATUM);
  tft.setTextColor(COL_DIM, COL_BG);
  tft.drawString("joining wifi", 160, 120, 2);

  WiFi.mode(WIFI_STA);
  WiFi.setSleep(WIFI_PS_NONE);
  WiFi.begin(WIFI_SSID, WIFI_PASS);
  uint32_t start = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - start < 20000) {
    delay(250);
  }

  if (WiFi.status() != WL_CONNECTED) {
    showLinkDown("wifi failed");
  } else {
    Serial.printf("wifi %s -> %s:%u\n", WiFi.localIP().toString().c_str(), QUOTA_HOST, (unsigned)QUOTA_PORT);
    delay(400);
    if (!fetchDevice()) showHttpDown();
  }
  lastPoll = millis();
}

void loop() {
  int boot = digitalRead(0);
  if (boot == LOW) {
    if (lastBoot == HIGH) {
      bootDownMs = millis();  // falling edge: restart settle window, swallows bounce
    } else if (!bootFired && millis() - bootDownMs >= 80) {
      cycleHero();  // held LOW a full 80ms: real press
      if (!fetchDevice()) showHttpDown();
      lastPoll = millis();
      bootFired = true;
    }
  } else {
    bootFired = false;  // released: re-arm for next press
  }
  lastBoot = boot;

  if (millis() - lastPoll >= pollMs) {
    lastPoll = millis();
    if (WiFi.status() != WL_CONNECTED) {
      WiFi.reconnect();
      showLinkDown("wifi dropped");
    } else if (!fetchDevice()) {
      showHttpDown();
    }
  }
}
