#pragma once
#include <stdint.h>
#include <stdio.h>
#include <string.h>

// How the clock prints: the payload's `ck`. Absent, or a key this build does not know, is 24-hour with seconds.
enum ClockStyle : uint8_t { CLOCK_24S = 0, CLOCK_12S = 1, CLOCK_12 = 2, CLOCK_24 = 3 };
inline uint8_t clockStyleFromKey(const char* ck) {
  if (!ck) return CLOCK_24S;
  if (!strcmp(ck, "12")) return CLOCK_12S;
  if (!strcmp(ck, "12s")) return CLOCK_12;
  if (!strcmp(ck, "24s")) return CLOCK_24;
  return CLOCK_24S;
}
// Seconds since midnight as text: `14:05:09`, `14:05`, `2:05:09 PM`, `2:05 PM`. At most 11 characters.
inline void clockText(char* output, size_t size, unsigned total, uint8_t style, bool seconds) {
  const unsigned h = total / 3600 % 24, m = total / 60 % 60, s = total % 60;
  const bool twelve = style == CLOCK_12S || style == CLOCK_12;
  const unsigned h12 = h % 12 ? h % 12 : 12;
  if (twelve && seconds) snprintf(output, size, "%u:%02u:%02u %s", h12, m, s, h < 12 ? "AM" : "PM");
  else if (twelve) snprintf(output, size, "%u:%02u %s", h12, m, h < 12 ? "AM" : "PM");
  else if (seconds) snprintf(output, size, "%02u:%02u:%02u", h, m, s);
  else snprintf(output, size, "%02u:%02u", h, m);
}

// Synchronize from the server's local time; count elapsed monotonic milliseconds.
// No timezone configuration or additional network requests are needed on the CYD.
class DisplayClock {
 public:
  bool sync(const char* text, uint64_t nowMs) {
    if (!text || strlen(text) != 8 || text[2] != ':' || text[5] != ':') return false;
    for (int i = 0; i < 8; ++i) {
      if (i != 2 && i != 5 && (text[i] < '0' || text[i] > '9')) return false;
    }
    const unsigned h = (text[0] - '0') * 10 + text[1] - '0';
    const unsigned m = (text[3] - '0') * 10 + text[4] - '0';
    const unsigned s = (text[6] - '0') * 10 + text[7] - '0';
    if (h > 23 || m > 59 || s > 59) return false;
    seconds_ = h * 3600 + m * 60 + s;
    syncedAt_ = nowMs;
    valid_ = true;
    return true;
  }

  void format(char* output, size_t size, uint64_t nowMs, uint8_t style = CLOCK_24S) const {
    const bool seconds = style == CLOCK_24S || style == CLOCK_12S;
    if (!valid_) { snprintf(output, size, "%s", seconds ? "--:--:--" : "--:--"); return; }
    clockText(output, size, at(nowMs), style, seconds);
  }
  // Hours and minutes only, in the same 12- or 24-hour style (the footer's LINK LOST time).
  void formatShort(char* output, size_t size, uint64_t nowMs, uint8_t style = CLOCK_24S) const {
    if (!valid_) { snprintf(output, size, "--:--"); return; }
    clockText(output, size, at(nowMs), style, false);
  }

 private:
  unsigned at(uint64_t nowMs) const {
    const uint64_t elapsed = nowMs >= syncedAt_ ? (nowMs - syncedAt_) / 1000 : 0;
    return (unsigned)((seconds_ + elapsed) % 86400);
  }
  bool valid_ = false;
  unsigned seconds_ = 0;
  uint64_t syncedAt_ = 0;
};

// Server clock base (spec §4): base = e - (esp_timer ms when GET() returned). Every sample is low by that
// poll's return trip, so the largest base in a short window is the closest one. The window is cleared on
// relink, so a clock from before an outage never outvotes the new link.
class ServerClockWindow {
 public:
  static const int kSize = 5;
  void clear() {
    count_ = 0;
    next_ = 0;
  }
  // Adds a sample and returns the window's largest base.
  int64_t add(int64_t base) {
    samples_[next_] = base;
    next_ = (next_ + 1) % kSize;
    if (count_ < kSize) count_++;
    int64_t best = samples_[0];
    for (int i = 1; i < count_; i++) {
      if (samples_[i] > best) best = samples_[i];
    }
    return best;
  }
  int count() const { return count_; }

 private:
  int64_t samples_[kSize] = {};
  int count_ = 0;
  int next_ = 0;
};
