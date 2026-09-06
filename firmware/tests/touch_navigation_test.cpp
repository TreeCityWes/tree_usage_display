#include "touch_navigation.h"
#include <assert.h>

int main() {
  TouchPress touch;
  assert(!touch.update(false, 0));
  assert(!touch.update(true, 10));
  assert(!touch.update(false, 30)); // brief noise is ignored
  assert(!touch.update(true, 100));
  assert(!touch.update(true, 139));
  assert(touch.update(true, 140));
  assert(!touch.update(true, 2000)); // holding never repeats
  assert(!touch.update(false, 2100));
  assert(!touch.update(true, 2120)); // a noisy release doesn't rearm
  assert(!touch.update(true, 2200));
  assert(!touch.update(false, 2300));
  assert(!touch.update(false, 2360));
  assert(!touch.update(true, 2400));
  assert(touch.update(true, 2440));
  TouchPress rollover;
  assert(!rollover.update(true, 0xfffffff0));
  assert(rollover.update(true, 0x20));
  assert(nextUsageScreen(0, 2, 3) == 2);
  assert(nextUsageScreen(1, 2, 3) == 2);
  assert(nextUsageScreen(2, 2, 3) == 3);
  assert(nextUsageScreen(3, 2, 3) == 4);
  assert(nextUsageScreen(4, 2, 3) == 0);
  assert(nextUsageScreen(0, 1, 1) == 1);
  assert(nextUsageScreen(1, 1, 1) == 0);
  assert(nextUsageScreen(0, 1, 0) == 0);
}
