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
}
