#pragma once
#include <stdint.h>
#include <stdio.h>
#include <string.h>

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

  void format(char* output, size_t size, uint64_t nowMs) const {
    if (!valid_) { snprintf(output, size, "--:--:--"); return; }
    const uint64_t elapsed = nowMs >= syncedAt_ ? (nowMs - syncedAt_) / 1000 : 0;
    const unsigned total = (seconds_ + elapsed) % 86400;
    snprintf(output, size, "%02u:%02u:%02u", total / 3600, (total / 60) % 60, total % 60);
  }

 private:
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
