#pragma once
#include <stdint.h>

// A stable press fires once; release must settle before another press can fire.
class TouchPress {
 public:
  bool update(bool pressed, uint32_t now) {
    if (pressed != candidate_) {
      candidate_ = pressed;
      since_ = now;
    }
    const uint32_t settle = candidate_ ? 40 : 60;
    if (candidate_ != stable_ && uint32_t(now - since_) >= settle) {
      stable_ = candidate_;
      return stable_;
    }
    return false;
  }
 private:
  bool candidate_ = false;
  bool stable_ = false;
  uint32_t since_ = 0;
};

// Tap from either roster into the first provider, then each provider and home.
inline int nextUsageScreen(int screen, int pages, int feeds) {
  if (feeds <= 0) return 0;
  if (screen < pages) return pages;
  return screen + 1 < pages + feeds ? screen + 1 : 0;
}
