// The link: why it is lost in words, how often to try again, and a bounded way to hash and hold a reply. Pure
// logic, host-tested (firmware/tests/cyd_link_test.cpp). The web preview prints the same words (cyd-screen.ts).
#pragma once
#include <stddef.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>
#include "cyd_layout.h"

// ---- Why --------------------------------------------------------------------------------
#define CYD_LINK_STARTING 0  // no attempt has finished yet
#define CYD_LINK_WIFI 1      // not on the Wi-Fi network
#define CYD_LINK_SERVER 2    // on Wi-Fi, no answer from the server
#define CYD_LINK_TOKEN 3     // 401 or 403
#define CYD_LINK_PATH 4      // 404
#define CYD_LINK_HTTP 5      // any other status
#define CYD_LINK_DATA 6      // an answer that could not be read

// main.cpp's own codes beside HTTPClient's negative ones.
#define CYD_HTTP_TOO_BIG -98
#define CYD_HTTP_BAD_JSON -99
#define CYD_HTTP_STALLED -97

static inline uint8_t cydLinkCause(bool wifiUp, int http) {
  if (!wifiUp) return CYD_LINK_WIFI;
  if (http == CYD_HTTP_TOO_BIG || http == CYD_HTTP_BAD_JSON || http == CYD_HTTP_STALLED) return CYD_LINK_DATA;
  if (http <= 0) return CYD_LINK_SERVER;
  if (http == 401 || http == 403) return CYD_LINK_TOKEN;
  if (http == 404) return CYD_LINK_PATH;
  return CYD_LINK_HTTP;
}

// A word or two: the explanation's status line and, with ` >`, the footer's left item (brief: beside
// `LINK LOST 12:00 PM` a portrait footer has 86 px left).
static inline const char* cydLinkWord(uint8_t cause, bool brief = false) {
  switch (cause) {
    case CYD_LINK_WIFI: return "NO WI-FI";
    case CYD_LINK_SERVER: return "NO SERVER";
    case CYD_LINK_TOKEN: return "BAD TOKEN";
    case CYD_LINK_PATH: return "NOT FOUND";
    case CYD_LINK_HTTP: return brief ? "ERROR" : "SERVER ERROR";
    case CYD_LINK_DATA: return "BAD REPLY";
    default: return "CONNECTING";
  }
}

// The page's title. Nothing is lost before the first poll has had its chance.
static inline const char* cydLinkTitle(uint8_t cause) { return cause == CYD_LINK_STARTING ? "STARTING" : "LINK LOST"; }

// What to do about it. where is the server (`192.168.1.50:43127`), ssid the saved network, http the last status.
static inline void cydLinkHelp(char* out, size_t n, uint8_t cause, const char* ssid, const char* where, int http) {
  switch (cause) {
    case CYD_LINK_WIFI: snprintf(out, n, "Cannot join %s. Check that the router is on and in range.", ssid); break;
    case CYD_LINK_SERVER:
      snprintf(out, n, "%s does not answer. Check that the server is running.", where);
      break;
    case CYD_LINK_TOKEN:
      snprintf(out, n, "The server refused this display (%d). Check the device token in setup: hold BOOT 10 s.", http);
      break;
    case CYD_LINK_PATH: snprintf(out, n, "%s answers, but not as a usage monitor. Check the address.", where); break;
    case CYD_LINK_HTTP: snprintf(out, n, "The server answered with error %d. Check its log.", http); break;
    case CYD_LINK_DATA:
      snprintf(out, n, "The reply was cut short or unreadable. Update the server and this display.");
      break;
    default: snprintf(out, n, "Asking %s for the first reading.", where); break;
  }
}

// Greedy word wrap into at most maxLines lines of maxW px; the last line takes the rest, cut with `.`. A word wider
// than a line is cut too. measure is the font's text width. Returns the lines used.
#define CYD_WRAP_N 48
template <typename Measure>
int cydWrap(const char* s, int maxW, int maxLines, Measure measure, char (*out)[CYD_WRAP_N]) {
  int lines = 0;
  while (*s && lines < maxLines) {
    while (*s == ' ') s++;
    if (!*s) break;
    size_t take = 0;
    for (size_t i = 1; i < CYD_WRAP_N; i++) {
      if (s[i] == ' ' || !s[i]) {
        char buf[CYD_WRAP_N];
        memcpy(buf, s, i);
        buf[i] = 0;
        if (measure(buf) > maxW) break;
        take = i;
      }
      if (!s[i]) break;
    }
    if (take && lines < maxLines - 1) {
      memcpy(out[lines], s, take);
      out[lines][take] = 0;
      s += take;
    } else if (take && !s[take]) {
      memcpy(out[lines], s, take + 1);
      s += take;
    } else if (lines == maxLines - 1) {
      cydFitText(s, maxW, measure, out[lines], CYD_WRAP_N);
      s += strlen(s);
    } else {
      char word[CYD_WRAP_N];
      size_t w = 0;
      while (s[w] && s[w] != ' ') w++;
      const size_t c = w < sizeof(word) ? w : sizeof(word) - 1;
      memcpy(word, s, c);
      word[c] = 0;
      cydFitText(word, maxW, measure, out[lines], CYD_WRAP_N);
      s += w;
    }
    lines++;
  }
  return lines;
}

// Where the explanation goes: under the dial in portrait (three lines, then the tap line), in the right column in
// landscape (seven).
struct CydHelpBox {
  int16_t x, y, w;
  uint8_t lines;
  bool centred;
};
static inline CydHelpBox cydHelpBox(bool land) {
  if (land) return CydHelpBox{CYD_DL_COL_X, 48, CYD_DL_COL_RIGHT - CYD_DL_COL_X, 8, false};
  return CydHelpBox{120, 232, 224, 3, true};
}
#define CYD_HELP_LINE_H 15
#define CYD_HELP_TAP "Tap to try again now"

// ---- The footer's left item -----------------------------------------------------------------
// While the link is lost: the cause, with ` >` because a tap there explains it. Else DEMO, else AUTO while the pages
// turn by themselves (the only sign that a BOOT hold took effect).
static inline void cydFooterLeft(char* out, size_t n, bool linkLost, uint8_t cause, bool demo, bool autoRotate) {
  if (linkLost) snprintf(out, n, "%s >", cydLinkWord(cause, true));
  else snprintf(out, n, "%s", demo ? "DEMO" : autoRotate ? "AUTO" : "");
}

// ---- A feed with old or no numbers -------------------------------------------------------------
// The detail page's status slot: the state word with how long ago the last reading was, and where to look, longest
// form first. age is a short duration (`45M`), "" when the server sent none.
template <typename Measure>
void cydStateHelp(char* out, size_t n, uint8_t state, const char* age, int maxW, Measure measure) {
  const char* word = cydStateWord(state);
  char cand[3][40];
  int nc = 0;
  if (state == CYD_STATE_STALE && age && age[0]) {
    snprintf(cand[nc++], sizeof(cand[0]), "%s %s, see /config", word, age);
    snprintf(cand[nc++], sizeof(cand[0]), "%s %s", word, age);
  } else if (state == CYD_STATE_STALE || state == CYD_STATE_WAITING) {
    snprintf(cand[nc++], sizeof(cand[0]), "%s, see /config", word);
  }
  snprintf(cand[nc++], sizeof(cand[0]), "%s", word);
  for (int i = 0; i < nc; i++) {
    if (i < nc - 1 && measure(cand[i]) > maxW) continue;
    snprintf(out, n, "%s", cand[i]);
    return;
  }
}

// ---- Trying again ------------------------------------------------------------------------------
// Polls while the server is away: the usual interval for the first three, then 15 s, then 30 s. A poll of a host
// that is switched off blocks for the connect timeout, so asking every 8 s froze taps and the clock a third of the
// time.
static inline uint32_t cydPollEvery(bool linkUp, uint32_t fails, uint32_t baseMs) {
  if (linkUp || fails <= 3) return baseMs;
  const uint32_t slow = fails <= 10 ? 15000UL : 30000UL;
  return slow > baseMs ? slow : baseMs;
}

// When to restart the Wi-Fi join. The driver reconnects by itself, so it gets 10 s first; after that a fresh join
// every 30 s. (The old code called reconnect() on every poll, which could cut off a join still in progress.) On
// Wi-Fi but with no answer for 5 minutes the join is restarted too, once per 5 minutes: an access point can drop a
// station without telling it.
#define CYD_WIFI_GRACE_MS 10000UL
#define CYD_WIFI_AGAIN_MS 30000UL
#define CYD_WIFI_SILENT_MS 300000UL
struct CydWifiWatch {
  bool down, silent;
  uint32_t downMs, silentMs;  // when the next join is counted from
  uint32_t waitMs;
};
// Call every pass. answered: the last poll got any answer at all. True: restart the join now.
static inline bool cydWifiKick(CydWifiWatch& w, bool wifiUp, bool answered, uint32_t now) {
  if (!wifiUp) {
    w.silent = false;
    if (!w.down) {
      w.down = true;
      w.downMs = now;
      w.waitMs = CYD_WIFI_GRACE_MS;
      return false;
    }
    if (now - w.downMs < w.waitMs) return false;
    w.downMs = now;
    w.waitMs = CYD_WIFI_AGAIN_MS;
    return true;
  }
  w.down = false;
  if (answered) {
    w.silent = false;
    return false;
  }
  if (!w.silent) {
    w.silent = true;
    w.silentMs = now;
    return false;
  }
  if (now - w.silentMs < CYD_WIFI_SILENT_MS) return false;
  w.silentMs = now;
  return true;
}

// ---- The redraw signature ------------------------------------------------------------------------
// A 64-bit FNV-1a of the payload's serialized frame, in place of two copies of it on the heap. serializeJson writes
// straight into it.
struct CydFrameHash {
  uint64_t h;
  uint32_t n;
  CydFrameHash() : h(14695981039346656037ULL), n(0) {}
  size_t write(uint8_t c) {
    h = (h ^ c) * 1099511628211ULL;
    n++;
    return 1;
  }
  size_t write(const uint8_t* p, size_t len) {
    for (size_t i = 0; i < len; i++) write(p[i]);
    return len;
  }
  uint64_t value() const { return h ? h : 1; }  // 0 means "no frame yet"
};
