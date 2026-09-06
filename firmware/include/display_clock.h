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
