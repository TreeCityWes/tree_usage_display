#include "display_clock.h"
#include <assert.h>
#include <initializer_list>

int main() {
  DisplayClock clock;
  char text[12];
  clock.format(text, sizeof(text), 0);
  assert(strcmp(text, "--:--:--") == 0);
  // Use a 64-bit monotonic timestamp beyond the 32-bit millis() wrap.
  const uint64_t start = 0xffffffffULL - 500;
  assert(clock.sync("23:59:58", start));
  clock.format(text, sizeof(text), start + 999);
  assert(strcmp(text, "23:59:58") == 0);
  clock.format(text, sizeof(text), start + 1000);
  assert(strcmp(text, "23:59:59") == 0);
  clock.format(text, sizeof(text), start + 5000);
  assert(strcmp(text, "00:00:03") == 0);
  clock.format(text, sizeof(text), start + 86465000);
  assert(strcmp(text, "00:01:03") == 0);
  for (const char* bad : {"24:00:00", "01:60:00", "01:00:60", "1:02:03", "12:34:56x", "--:--:--"}) {
    assert(!clock.sync(bad, start));
  }
  assert(!clock.sync(nullptr, start));
  assert(clock.sync("12:00:00", start + 6000));
  clock.format(text, sizeof(text), start + 7000);
  assert(strcmp(text, "12:00:01") == 0);

  // Server clock base: the largest of the last five samples wins (each is low by its return trip).
  ServerClockWindow win;
  const int64_t e0 = 1763700000000LL;  // a 2025 epoch in ms: needs all 64 bits
  assert(win.add(e0 - 120) == e0 - 120);
  assert(win.add(e0 - 40) == e0 - 40);    // a quicker return trip moves the base up
  assert(win.add(e0 - 300) == e0 - 40);   // one slow handshake does not move it down
  assert(win.add(e0 - 90) == e0 - 40 && win.add(e0 - 80) == e0 - 40);
  assert(win.count() == 5);
  assert(win.add(e0 - 200) == e0 - 40);   // replaces the oldest (-120)
  assert(win.add(e0 - 210) == e0 - 80);   // replaces -40: it has aged out of the window
  // Relink: the window starts over, so the old link's best sample no longer counts.
  win.clear();
  assert(win.count() == 0);
  assert(win.add(e0 - 500) == e0 - 500);
}
