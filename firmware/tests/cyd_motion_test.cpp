#include "cyd_motion.h"
#include <assert.h>
#include <math.h>
#include <stdio.h>
#include <string.h>

static bool near(float a, float b, float eps = 0.01f) { return fabsf(a - b) <= eps; }

static void easing() {
  assert(near(cydEaseOutCubic(0.0f), 0.0f));
  assert(near(cydEaseOutCubic(33.0f / 450.0f), 0.20426f, 0.0005f));
  assert(near(cydEaseOutCubic(0.5f), 0.875f, 0.0001f));
  assert(near(cydEaseOutCubic(1.0f), 1.0f));
  assert(near(cydEaseOutCubic(2.0f), 1.0f) && near(cydEaseOutCubic(-1.0f), 0.0f));  // clamped
  assert(cydRound(87.5f) == 88 && cydRound(87.49f) == 87 && cydRound(0.5f) == 1);  // Math.round, half up
  assert(cydLevelIndex(69.4f, 70, 90) == 0 && cydLevelIndex(69.5f, 70, 90) == 1);  // from the rounded value
  assert(cydLevelIndex(89.5f, 70, 90) == 2 && cydLevelIndex(150.0f, 70, 90) == 2);
}

static void tween() {
  const uint32_t key = cydTrackKey("claude", "5H", 70, 90, CYD_STATE_NONE);
  const CydTrack rest = cydRestingTrack(key, 0, 70, 90);
  const uint32_t t0 = 1000;
  CydTrack t = cydRetarget(&rest, key, 100, 70, 90, t0, false, false, t0);
  assert(t.moving && t.startMs == t0);
  CydSample s = cydSampleTrack(t, t0);  // 0 ms
  assert(near(s.shown, 0) && s.value == 0 && !s.idle && s.minCells == 3 && s.wide == 100 && s.level == 0);
  s = cydSampleTrack(t, t0 + 33);
  assert(near(s.shown, 20.426f, 0.05f) && s.value == 20 && s.level == 0);
  s = cydSampleTrack(t, t0 + 225);
  assert(near(s.shown, 87.5f, 0.001f) && s.value == 88 && s.level == 1);
  assert(!cydTrackDue(t, t0 + 449));
  s = cydSampleTrack(t, t0 + 450);  // commit point: at rest on the target
  assert(s.idle && near(s.shown, 100) && s.value == 100 && s.level == 2 && cydTrackDue(t, t0 + 450));
  s = cydSampleTrack(t, t0 + 5000);  // past the end
  assert(s.idle && s.value == 100);
  // At rest the reserved cells and the wide value are the target's own.
  CydTrack c = t;
  cydCommitTrack(c);
  s = cydSampleTrack(c, t0 + 500);
  assert(!c.moving && s.minCells == 3 && s.wide == 100);
  CydTrack d = cydRetarget(&c, key, 40, 70, 90, t0 + 600, false, false, t0 + 600);
  s = cydSampleTrack(d, t0 + 600);
  assert(s.minCells == 3 && s.wide == 100);  // a fall keeps the larger end's cells through the tween
  assert(cydSampleTrack(d, t0 + 1050).minCells == 2);

  // Across the 2^32 wrap: w0 is 128 ms before it, so the 225 ms sample really lands past 0.
  const uint32_t w0 = 0xFFFFFF80u;
  CydTrack wt = cydRetarget(&rest, key, 100, 70, 90, w0, false, false, w0);
  assert((uint32_t)(w0 + 225u) < w0);  // the sample time wrapped
  assert(near(cydSampleTrack(wt, w0 + 225).shown, 87.5f, 0.001f));
  assert(cydTrackDue(wt, w0 + 450) && !cydTrackDue(wt, w0 + 449));
  assert(!cydTrackOverdue(wt, w0 + 699) && cydTrackOverdue(wt, w0 + 700));  // the deadline across the wrap

  // from == to: a reading equal to what is shown now rests there (no zero-length tween).
  const CydTrack eq = cydRetarget(&t, key, 0, 70, 90, t0, false, false, t0);  // t shows its `from` (0) at t0
  assert(!eq.moving && near(eq.to, 0) && cydSampleTrack(eq, t0).idle);

  // The hard deadline: 700 ms after the start.
  assert(!cydTrackOverdue(t, t0 + 699) && cydTrackOverdue(t, t0 + 700));

  // A start in the future (the Day 8 demo hook) holds `from` until then.
  CydTrack p = cydRetarget(&rest, key, 50, 70, 90, t0, false, false, t0 + 500);
  assert(p.startMs == t0 + 500 && cydTrackPending(p, t0 + 10));
  s = cydSampleTrack(p, t0 + 499);
  assert(near(s.shown, 0) && !s.idle && !cydTrackDue(p, t0 + 900));
  assert(cydTrackDue(p, t0 + 950) && !cydTrackOverdue(p, t0 + 1199) && cydTrackOverdue(p, t0 + 1200));
  // A start already in the past begins now.
  CydTrack q = cydRetarget(&rest, key, 50, 70, 90, t0, false, false, t0 - 300);
  assert(q.startMs == t0);
}

static void snapKey() {
  const uint32_t k = cydTrackKey("claude", "5H", 70, 90, CYD_STATE_NONE);
  assert(k == cydTrackKey("claude", "5H", 70, 90, CYD_STATE_NONE));
  assert(k != cydTrackKey("claude", "W", 70, 90, CYD_STATE_NONE));       // worst window changed
  assert(k != cydTrackKey("claude", "5H", 75, 90, CYD_STATE_NONE));      // thresholds changed
  assert(k != cydTrackKey("claude", "5H", 70, 95, CYD_STATE_NONE));
  assert(k != cydTrackKey("claude", "5H", 70, 90, CYD_STATE_STALE));     // recovery from stale
  assert(k != cydTrackKey("codex", "5H", 70, 90, CYD_STATE_NONE));
  assert(cydTrackKey("ab", "c", 1, 2, 0) != cydTrackKey("a", "bc", 1, 2, 0));
  const CydTrack rest = cydRestingTrack(k, 20, 70, 90);
  // No track, or an invalid one: the first reading snaps.
  CydTrack t = cydRetarget(nullptr, k, 60, 70, 90, 100, false, false, 100);
  assert(!t.moving && near(t.to, 60));
  CydTrack none = rest;
  none.valid = false;
  assert(!cydRetarget(&none, k, 60, 70, 90, 100, false, false, 100).moving);
  // A new key snaps.
  const uint32_t k2 = cydTrackKey("claude", "W", 70, 90, CYD_STATE_NONE);
  t = cydRetarget(&rest, k2, 60, 70, 90, 100, false, false, 100);
  assert(!t.moving && t.key == k2 && near(cydSampleTrack(t, 100).shown, 60));
  // snap (quiet hours, link lost, a snap switch) rests at the target.
  assert(!cydRetarget(&rest, k, 60, 70, 90, 100, true, false, 100).moving);
  // The same key and a new target tweens; the same target keeps the running track.
  t = cydRetarget(&rest, k, 60, 70, 90, 100, false, false, 100);
  assert(t.moving);
  const CydTrack same = cydRetarget(&t, k, 60, 70, 90, 200, false, false, 200);
  assert(same.moving && same.startMs == 100);
  // An interrupting poll tweens on from the current shown.
  const float mid = cydSampleTrack(t, 200).shown;
  const CydTrack on = cydRetarget(&t, k, 30, 70, 90, 200, false, false, 200);
  assert(on.moving && near(on.from, mid, 0.0001f) && on.startMs == 200);
}

static void litAndRanges() {
  assert(cydLitAt(0, SEG_DIAL_COUNT) == 0 && cydLitAt(100, SEG_DIAL_COUNT) == 30 && cydLitAt(150, 30) == 30);
  assert(cydLitAt(20.426f, SEG_DIAL_COUNT) == 7 && cydLitAt(20.426f, SEG_BAR_CELLS) == 5);
  assert(cydLitAt(50, SEG_DIAL_COUNT) == 15 && cydLitAt(50.1f, SEG_DIAL_COUNT) == 16);
  assert(cydLitAt(87.5f, SEG_BAR_CELLS) == 18 && cydLitAt(0.01f, SEG_BAR_CELLS) == 1);
  int lo = -9, hi = -9;
  assert(cydFlipRange(5, 8, false, &lo, &hi) && lo == 4 && hi == 8);  // old needle 4 .. new needle 7
  assert(cydFlipRange(8, 5, false, &lo, &hi) && lo == 4 && hi == 8);
  assert(cydFlipRange(0, 3, false, &lo, &hi) && lo == 0 && hi == 3);
  assert(cydFlipRange(3, 0, false, &lo, &hi) && lo == 0 && hi == 3);
  assert(!cydFlipRange(5, 5, false, &lo, &hi));
  assert(cydFlipRange(5, 5, true, &lo, &hi) && lo == 0 && hi == 5);  // a level change recolours every lit mark
  assert(cydFlipRange(7, 12, true, &lo, &hi) && lo == 0 && hi == 12);
  assert(!cydFlipRange(0, 0, true, &lo, &hi));
  assert(cydNeedleIndex(0) == -1 && cydNeedleIndex(7) == 6 && cydNeedleIndex(30) == 29);
  // At rest the drawers get whole percents as floats: they must light exactly Day 6's integer count.
  for (int p = -5; p <= 125; p++) {
    assert(cydLitAt((float)p, SEG_DIAL_COUNT) == segLitCount(p, SEG_DIAL_COUNT));
    assert(cydLitAt((float)p, SEG_BAR_CELLS) == segLitCount(p, SEG_BAR_CELLS));
  }
  CydSample a = {20.4f, 20, 2, 20, 0, false, 1.0f}, b = a;
  b.shown = 20.45f;
  assert(!cydDigitsChanged(a, b));
  b.value = 21;
  assert(cydDigitsChanged(a, b));
  b = a;
  b.minCells = 3;
  assert(cydDigitsChanged(a, b));
}

static bool inside(const CydRect& r, float x, float y) { return x >= r.x && y >= r.y && x < r.x + r.w && y < r.y + r.h; }

static void rects() {
  const CydRect a = {10, 30, 20, 10}, b = {25, 20, 10, 5}, none = {0, 0, 0, 0};
  const CydRect u = cydRectUnion(a, b);
  assert(u.x == 10 && u.y == 20 && u.w == 25 && u.h == 20);
  const CydRect un = cydRectUnion(none, a);
  assert(un.x == a.x && un.w == a.w && cydRectEmpty(none));
  // Clipped to the panel...
  const CydRect big = {-5, 300, 260, 40};
  const CydRect c = cydRectClip(big, 240, 320);
  assert(c.x == 0 && c.y == 300 && c.w == 240 && c.h == 20);
  // ...and clear of the 92x24 clock patch at the top right, only when it reaches into it.
  const CydRect top = {140, 10, 60, 40};
  const CydRect ct = cydRectClip(top, 240, 320);
  assert(ct.y == 24 && ct.h == 26 && ct.x == 140 && ct.w == 60);
  const CydRect left = {8, 10, 100, 40};  // ends at x 108, left of the patch (x 148)
  assert(cydRectClip(left, 240, 320).y == 10);
  const CydRect land = {200, 0, 50, 30};  // landscape: the patch is [228, 320)
  assert(cydRectClip(land, 320, 240).y == 24);
  // Dial segment boxes (portrait ring: centre 120,150, r 78, ir 62): segment 0 starts at 45 degrees,
  // bottom left (TFT angles: 0 = 6 o'clock, clockwise).
  const CydRect s0 = cydDialSegBox(120, 150, 78, 62, 0, 1);
  float x, y;
  cydDialPoint(120, 150, 78, 45, &x, &y);
  assert(inside(s0, x, y));
  cydDialPoint(120, 150, 62, 51, &x, &y);
  assert(inside(s0, x, y));
  assert(s0.w < 24 && s0.h < 24);  // one segment, not the ring
  const CydRect all = cydDialSegBox(120, 150, 78, 62, 0, SEG_DIAL_COUNT);
  assert(all.x >= 120 - 78 - 3 && all.x + all.w <= 120 + 78 + 4 && all.y >= 150 - 78 - 3);
  for (int deg = 45; deg <= 315; deg += 5) {
    cydDialPoint(120, 150, 78, (float)deg, &x, &y);
    assert(inside(all, x, y));
  }
  assert(cydRectEmpty(cydDialSegBox(120, 150, 78, 62, 4, 4)));
  // Bar cells [lo, hi): the x span of those cells, with the tick overhang rows.
  const CydRect bc = cydBarCellsBox(36, 100, 10, 7, 2, 5);
  assert(bc.x == 36 + 2 * 8 && bc.w == 3 * 8 - 1 && bc.y == 98 && bc.h == 14);
  assert(cydRectEmpty(cydBarCellsBox(36, 100, 10, 7, 3, 3)));
}

static bool flashes(float from, float to, bool muted = false) {
  const CydTrack r = cydRestingTrack(7, from, 70, 90);
  return cydRetarget(&r, 7, to, 70, 90, 0, false, muted, 0).flash;
}

static void upCrossing() {
  const uint32_t k = 7;
  const CydTrack at60 = cydRestingTrack(k, 60, 70, 90);
  CydTrack t = cydRetarget(&at60, k, 80, 70, 90, 0, false, false, 0);
  assert(t.flash);
  CydTrack c = t;
  assert(cydCommitTrack(c) && !c.moving && !cydCommitTrack(c));  // once, then resting
  assert(!flashes(80, 60));         // down-crossing
  assert(!flashes(95, 5));          // reset
  assert(!flashes(60, 69));         // no crossing
  assert(flashes(75, 95));          // warn -> crit
  assert(!flashes(60, 80, true));   // muted feeds never flash
  // Interrupt after the needle already passed warn: the crossing still flashes on the new reading.
  const float mid = cydSampleTrack(t, 100).shown;
  assert(cydLevelIndex(mid, 70, 90) == 1);
  CydTrack i1 = cydRetarget(&t, k, 82, 70, 90, 100, false, false, 100);
  assert(i1.flash && i1.base == 0);
  // Interrupt back below warn: no flash, but the floor stays at ok...
  CydTrack i2 = cydRetarget(&t, k, 65, 70, 90, 100, false, false, 100);
  assert(!i2.flash && i2.base == 0 && !cydCommitTrack(i2));
  // ...so a later rise across warn flashes against it.
  const CydTrack back = cydRetarget(&t, k, 65, 70, 90, 100, false, false, 100);
  CydTrack i3 = cydRetarget(&back, k, 85, 70, 90, 200, false, false, 200);
  assert(i3.flash);
  // After a commit at warn, a rise that stays in warn does not flash.
  CydTrack w = cydRestingTrack(k, 75, 70, 90);
  assert(!cydRetarget(&w, k, 85, 70, 90, 0, false, false, 0).flash);
  // A snap never flashes.
  CydTrack s = cydRetarget(&at60, k, 95, 70, 90, 0, true, false, 0);
  assert(!s.flash && !cydCommitTrack(s));
  // ...but the LED still blinks for a snapped up-crossing on the same key (fix 3).
  assert(cydSnapUpCrossing(&at60, k, 95, 70, 90, 0, false));
  assert(cydSnapUpCrossing(&at60, k, 80, 70, 90, 0, false));
  assert(!cydSnapUpCrossing(&at60, k, 65, 70, 90, 0, false));      // no crossing
  assert(!cydSnapUpCrossing(&at60, k, 95, 70, 90, 0, true));       // muted
  assert(!cydSnapUpCrossing(&at60, k + 1, 95, 70, 90, 0, false));  // a new key
  assert(!cydSnapUpCrossing(nullptr, k, 95, 70, 90, 0, false));    // relink: the caller passes no prev
  const CydTrack at95 = cydRestingTrack(k, 95, 70, 90);
  assert(!cydSnapUpCrossing(&at95, k, 60, 70, 90, 0, false));      // down
  // Mid-tween: judged against min(committed, shown), as the tweened path is.
  assert(cydSnapUpCrossing(&t, k, 95, 70, 90, 100, false));         // t: 60 -> 80, shown already in warn
  assert(!cydSnapUpCrossing(&w, k, 85, 70, 90, 0, false));          // resting at warn, stays in warn
}

static void windows() {
  const uint32_t k = 11;
  const char* codes[2] = {"5H", "W"};
  const char* other[2] = {"W", "5H"};
  const uint32_t sig = cydWindowSig(codes, 2), sig2 = cydWindowSig(other, 2);
  assert(sig != sig2);
  const float first[2] = {60, 20};
  // The first reading: windows rest at their targets.
  const CydTrack r = cydRetargetWindows(cydRestingTrack(k, 60, 70, 90), nullptr, first, 2, sig, 0, false, 0);
  assert(r.nW == 2 && r.wSig == sig && near(r.wFrom[1], 20) && near(r.wTo[1], 20));
  CydSample s = cydSampleTrack(r, 0);
  assert(near(cydWindowShown(r, s, 1, 20), 20) && near(cydWindowShown(r, s, 0, 60), 60));
  // The dial and another window move: both ease on the dial's fraction.
  const float next[2] = {80, 40};
  const uint32_t t0 = 1000;
  CydTrack t = cydRetarget(&r, k, 80, 70, 90, t0, false, false, t0);
  t = cydRetargetWindows(t, &r, next, 2, sig, t0, false, t0);
  assert(t.moving && near(t.wFrom[1], 20) && near(t.wTo[1], 40));
  s = cydSampleTrack(t, t0 + 225);
  assert(near(s.frac, 0.875f, 0.001f));
  assert(near(cydWindowShown(t, s, 0, 80), s.shown, 0.001f));          // window 0 is the dial
  assert(near(cydWindowShown(t, s, 1, 40), 37.5f, 0.001f));            // 20 + 20 * 0.875
  assert(near(cydWindowShown(t, s, 1, 33), 33));                      // not this track's target: static
  assert(near(cydWindowShown(t, s, 2, 7), 7));                        // no window 2
  assert(near(cydWindowShown(t, cydSampleTrack(t, t0 + 450), 1, 40), 40));
  // Commit rests the windows at their targets.
  CydTrack c = t;
  cydCommitTrack(c);
  assert(near(c.wFrom[1], 40) && near(c.wTo[1], 40));
  // A changed window set (or order) snaps the windows.
  CydTrack x = cydRetarget(&r, k, 80, 70, 90, t0, false, false, t0);
  x = cydRetargetWindows(x, &r, next, 2, sig2, t0, false, t0);
  assert(near(x.wFrom[1], 40) && near(cydWindowShown(x, cydSampleTrack(x, t0 + 100), 1, 40), 40));
  // So does a different window count, and a snap.
  x = cydRetargetWindows(cydRetarget(&r, k, 80, 70, 90, t0, false, false, t0), &r, next, 1, sig, t0, false, t0);
  assert(x.nW == 1 && near(x.wFrom[0], 80));
  x = cydRetargetWindows(cydRetarget(&r, k, 80, 70, 90, t0, true, false, t0), &r, next, 2, sig, t0, true, t0);
  assert(!x.moving && near(x.wFrom[1], 40));
  // The dial's target is unchanged but another window moved: a tween whose dial holds still.
  const float side[2] = {60, 50};
  CydTrack h = cydRetarget(&r, k, 60, 70, 90, t0, false, false, t0);
  assert(!h.moving);
  h = cydRetargetWindows(h, &r, side, 2, sig, t0, false, t0);
  assert(h.moving && !h.flash && near(h.from, 60) && near(h.to, 60) && h.startMs == t0);
  s = cydSampleTrack(h, t0 + 225);
  assert(near(s.shown, 60) && near(cydWindowShown(h, s, 1, 50), 46.25f, 0.001f));  // 20 + 30 * 0.875
  // Nothing changed at all: the resting track stays at rest.
  const CydTrack same = cydRetargetWindows(cydRetarget(&r, k, 60, 70, 90, t0, false, false, t0), &r, first, 2, sig,
                                           t0, false, t0);
  assert(!same.moving);
  // An interrupting poll eases each window on from where it is drawn now.
  const float third[2] = {90, 10};
  CydTrack i = cydRetarget(&t, k, 90, 70, 90, t0 + 225, false, false, t0 + 225);
  i = cydRetargetWindows(i, &t, third, 2, sig, t0 + 225, false, t0 + 225);
  assert(i.moving && near(i.wFrom[1], 37.5f, 0.001f) && near(i.wTo[1], 10));
}

static void blinkCoalescing() {
  CydBlink b = {0, 0, false};
  assert(cydBlinkStep(b, 0, 500) == -1);                                 // nothing counted
  assert(cydBlinkStep(b, 2, 1000) == 0);                                 // two crossings in one tick: one blink
  assert(cydBlinkStep(b, 2, 1060) == 60);
  assert(cydBlinkStep(b, 3, 1100) == 100);                               // a crossing mid-blink: not restarted
  assert(cydBlinkStep(b, 3, 1239) == 239);
  assert(cydBlinkStep(b, 3, 1240) == -1);                                // four phases done
  assert(cydBlinkStep(b, 4, 1300) == 0);                                 // a later crossing: a fresh blink
  assert(cydBlinkStep(b, 5, 1540) == 0);                                 // ended and recounted in one tick
  CydBlink w = {7, 0xFFFFFFF0u, true};
  assert(cydBlinkStep(w, 7, 0x00000010u) == 0x20);                       // across the wrap
}

// FONT2's advances: digits 8 px, '%' 9, '+' 6, '-' 6.
static int font2W(const char* s) {
  int w = 0;
  for (; *s; s++) w += *s == '%' ? 9 : (*s == '+' || *s == '-') ? 6 : 8;
  return w;
}

static bool covers(const CydRect& u, const CydRect& r) {
  return r.x >= u.x && r.y >= u.y && r.x + r.w <= u.x + u.w && r.y + r.h <= u.y + u.h;
}

static void valueText() {
  int c[6];
  int n = cydWideCandidates(990, 1005, c);
  assert(n == 4 && c[0] == 990 && c[1] == 1005 && c[2] == 999 && c[3] == 1000);
  assert(cydWideCandidates(1005, 990, c) == 4);                         // either order
  assert(cydWideCandidates(40, 40, c) == 1 && c[0] == 40);
  assert(cydWideCandidates(5, 120, c) == 4);                            // 5, 120, 9, 99
  assert(font2W("999%") == 33 && font2W("999+") == 30);
  // 999% is wider than 999+: the 990 -> 1005 slot is 33, not the end value's 30.
  assert(cydValueSlotW(990, 1005, font2W) == 33 && cydValueSlotW(1005, 990, font2W) == 33);
  assert(cydValueSlotW(1005, 1005, font2W) == 30 && cydValueSlotW(5, 5, font2W) == 17);
  assert(cydValueSlotW(5, 120, font2W) == 33 && cydValueSlotW(95, 99, font2W) == 25);
  // Portrait dense: value right-aligned to x 232. The union of 999% and 999+ clears all of 999%, and stays
  // right of the code column (x 140-196).
  const int top = CYD_CONTENT_TOP + 2;
  const CydRect pOld = cydValueBox(CYD_P_DIGIT_RIGHT, top, font2W("999%"));
  const CydRect pNew = cydValueBox(CYD_P_DIGIT_RIGHT, top, font2W("999+"));
  const CydRect pu = cydRectUnion(pOld, pNew);
  assert(covers(pu, pOld) && covers(pu, pNew) && pu.x == 199 && pu.w == 33);
  assert(pu.x > CYD_P_DENSE_CODE_X + CYD_P_DENSE_CODE_W);
  // Landscape dense: in both columns the name slot ends left of the widest value box for the whole tween.
  for (int col = 0; col < 2; col++) {
    const int x = cydLandscapeCellX(col), right = x + CYD_L_CELL_W;
    const int slot = cydValueSlotW(990, 1005, font2W);
    const int nameRight = x + CYD_L_CELL_W - slot - 6;
    const CydRect lOld = cydValueBox(right, top, font2W("999%"));
    const CydRect lNew = cydValueBox(right, top, font2W("999+"));
    const CydRect lu = cydRectUnion(lOld, lNew);
    assert(covers(lu, lOld) && covers(lu, lNew) && lu.x + lu.w == right);
    assert(nameRight < lOld.x && nameRight < lNew.x && nameRight < lu.x);
  }
}

static bool insideRing(const CydDetail& d, const CydRect& r) {
  const float xs[2] = {(float)r.x, (float)(r.x + r.w)}, ys[2] = {(float)r.y, (float)(r.y + r.h)};
  for (int a = 0; a < 2; a++)
    for (int b = 0; b < 2; b++) {
      const float dx = xs[a] - d.cx, dy = ys[b] - d.cy;
      if (sqrtf(dx * dx + dy * dy) >= (float)d.ir) return false;
    }
  return true;
}

static void digitBoxes() {
  // Every seven-segment size fits a 100 x 50 box, with or without the third digit and suffix.
  for (int i = 0; i < SEG_DIGIT_SIZE_COUNT; i++) {
    const SegDigitSize& s = SEG_DIGIT_SIZES[i];
    assert(s.h <= 50 && s.group2 <= 100 && s.group3 <= 100);
    const int vals[6] = {0, 9, 99, 100, 999, 1000};
    for (int v = 0; v < 6; v++)
      for (int mc = 0; mc <= 3; mc += 3) assert(cydDigitGroupW(s.h, vals[v], false, mc) <= 100);
    assert(cydDigitGroupW(s.h, 0, true, 0) <= 100);
  }
  assert(cydDigitGroupW(25, 50, false, 0) == 0);  // a height with no metrics
  // The detail page's digit box: the union of every box a tween can step between (2 and 3 digits, 999+, the
  // waiting dashes, held at 3 cells) stays inside the ring's inner radius in both orientations.
  for (int land = 0; land < 2; land++) {
    const CydDetail d = cydDetail(land != 0);
    CydRect all = {0, 0, 0, 0};
    for (int v = 0; v <= 1005; v++)
      for (int mc = 0; mc <= 3; mc += 3) {
        const CydRect b = cydDetailDigitBox(d, v, false, mc);
        assert(!cydRectEmpty(b) && insideRing(d, b));
        all = cydRectUnion(all, b);
      }
    all = cydRectUnion(all, cydDetailDigitBox(d, 0, true, 0));
    assert(insideRing(d, all));
    // 999% -> 999+ at the three-digit height: the union covers both.
    const CydRect a = cydDetailDigitBox(d, 999, false, 3), b = cydDetailDigitBox(d, 1000, false, 3);
    const CydRect u = cydRectUnion(a, b);
    assert(covers(u, a) && covers(u, b) && insideRing(d, u));
  }
}

static void critBeat() {
  // Both peak ends are inclusive (the phone's keyframe at each `end` is still at the peak; fix 14).
  assert(cydCritPeak(0) && cydCritPeak(119) && cydCritPeak(120) && !cydCritPeak(121) && !cydCritPeak(199));
  assert(cydCritPeak(200) && cydCritPeak(319) && cydCritPeak(320) && !cydCritPeak(321));
  assert(!cydCritPeak(1399) && cydCritPeak(1400));
  const int64_t big = 1400LL * 1259285715LL;  // 1,763,000,001,000 ms: a 2025-era server epoch on a peak start
  assert(cydCritPeak(big) && cydCritPeak(big + 120) && !cydCritPeak(big + 121) && cydCritPeak(big + 250));
  assert(!cydCritPeak(big + 1399) && cydCritPeak(big + 1400));
  assert(!cydCritPeak(-1) && cydCritPeak(-1400));  // a negative epoch keeps the phase
}

static uint16_t redAt(uint8_t mode, int64_t e, bool demo = false, int32_t blink = -1, uint32_t modeMs = 0) {
  CydLedIn in = {mode, 54, 255, 154, demo, false};
  return cydLedLevels(in, e, modeMs, blink).r;
}

static void waveforms() {
  // ok: theme glow (#36ff9a here), 8-28% on a 6 s sine, lowest at phase 0; 16-45% in demo.
  CydLedIn ok = {CYD_LED_OK, 54, 255, 154, false, false};
  assert(cydLedLevels(ok, 0, 0, -1).g == cydPct16(8) && cydLedLevels(ok, 3000, 0, -1).g == cydPct16(28));
  assert(cydLedLevels(ok, 6000, 0, -1).g == cydPct16(8));
  const CydRgb16 lo = cydLedLevels(ok, 0, 0, -1);
  assert(lo.r == cydHue(54, 255, 154, cydPct16(8)).r && lo.b == cydHue(54, 255, 154, cydPct16(8)).b);
  ok.demo = true;
  assert(cydLedLevels(ok, 0, 0, -1).g == cydPct16(16) && cydLedLevels(ok, 3000, 0, -1).g == cydPct16(45));
  uint16_t mn = 65535, mx = 0;
  for (int64_t e = 0; e < 6000; e += 20) {
    const uint16_t g = cydLedLevels(ok, e, 0, -1).g;
    if (g < mn) mn = g;
    if (g > mx) mx = g;
  }
  assert(mn == cydPct16(16) && mx == cydPct16(45));
  // warn: amber, 15-60% on 2.4 s.
  assert(redAt(CYD_LED_WARN, 0) == cydPct16(15) && redAt(CYD_LED_WARN, 1200) == cydPct16(60));
  assert(redAt(CYD_LED_WARN, 2400) == cydPct16(15) && redAt(CYD_LED_WARN, 600) == redAt(CYD_LED_WARN, 1800));
  CydLedIn warn = {CYD_LED_WARN, 0, 0, 0, false, false};
  const CydRgb16 wl = cydLedLevels(warn, 1200, 0, -1);
  assert(wl.g == cydHue(CYD_AMBER_R, CYD_AMBER_G, CYD_AMBER_B, cydPct16(60)).g && wl.b == 0);
  // crit: red, 20% base, 100% on the beat; period 1,400 ms.
  assert(redAt(CYD_LED_CRIT, 0) == 65535 && redAt(CYD_LED_CRIT, 150) == cydPct16(20));
  assert(redAt(CYD_LED_CRIT, 1400 + 210) == 65535 && redAt(CYD_LED_CRIT, 1400 + 320) == 65535);
  assert(redAt(CYD_LED_CRIT, 1400 + 321) == cydPct16(20));
  CydLedIn crit = {CYD_LED_CRIT, 54, 255, 154, true, false};
  assert(cydLedLevels(crit, 0, 0, -1).g == 0 && cydLedLevels(crit, 0, 0, -1).b == 0);
  // Portal and OTA: blue; the boot lamp test runs red, green, blue, then dark.
  CydLedIn portal = {CYD_LED_PORTAL, 0, 0, 0, false, false};
  assert(cydLedLevels(portal, 12345, 0, -1).b == cydPct16(50) && cydLedLevels(portal, 0, 0, -1).r == 0);
  CydLedIn ota = {CYD_LED_OTA, 0, 0, 0, false, false};
  assert(cydLedLevels(ota, 0, 0, -1).b == cydPct16(50) && cydLedLevels(ota, 0, 500, -1).b == 0);
  CydLedIn boot = {CYD_LED_BOOT, 0, 0, 0, false, false};
  assert(cydLedLevels(boot, 0, 0, -1).r == cydPct16(50) && cydLedLevels(boot, 0, 0, -1).g == 0);
  assert(cydLedLevels(boot, 0, 200, -1).g == cydPct16(50) && cydLedLevels(boot, 0, 400, -1).b == cydPct16(50));
  const CydRgb16 dark = cydLedLevels(boot, 0, 600, -1);
  assert(dark.r == 0 && dark.g == 0 && dark.b == 0);
}

static void linkAndBlink() {
  // Link lost: amber at 15%, 0.5 Hz, on for the first half of every 2 s.
  assert(redAt(CYD_LED_LINK_LOST, 0) == cydPct16(15) && redAt(CYD_LED_LINK_LOST, 999) == cydPct16(15));
  assert(redAt(CYD_LED_LINK_LOST, 1000) == 0 && redAt(CYD_LED_LINK_LOST, 1999) == 0);
  assert(redAt(CYD_LED_LINK_LOST, 2000) == cydPct16(15));
  assert(redAt(CYD_LED_LINK_LOST, 0, false, 0) == cydPct16(15));  // the up-crossing blink never rides on it
  // Double blink: on, off, on, back to the state, 60 ms each.
  assert(cydBlinkPhase(0) == CYD_BLINK_ON && cydBlinkPhase(59) == CYD_BLINK_ON);
  assert(cydBlinkPhase(60) == CYD_BLINK_OFF && cydBlinkPhase(119) == CYD_BLINK_OFF);
  assert(cydBlinkPhase(120) == CYD_BLINK_ON && cydBlinkPhase(179) == CYD_BLINK_ON);
  assert(cydBlinkPhase(180) == CYD_BLINK_STATE && cydBlinkPhase(239) == CYD_BLINK_STATE);
  const uint16_t state = redAt(CYD_LED_WARN, 0);
  assert(redAt(CYD_LED_WARN, 0, false, 0) == 65535 && redAt(CYD_LED_WARN, 0, false, 60) == 0);
  assert(redAt(CYD_LED_WARN, 0, false, 120) == 65535 && redAt(CYD_LED_WARN, 0, false, 180) == state);
  assert(redAt(CYD_LED_CRIT, 150, false, 10) == 65535 && redAt(CYD_LED_CRIT, 150, false, 70) == 0);
  assert(redAt(CYD_LED_WARN, 0, false, -1) == state);
}

static void quiet() {
  for (uint8_t m = CYD_LED_OFF; m <= CYD_LED_OTA; m++) {
    for (int64_t e = 0; e < 2800; e += 140) {
      CydLedIn in = {m, 54, 255, 154, true, true};
      const CydRgb16 c = cydLedLevels(in, e, (uint32_t)e, 0);  // even mid-blink and mid-lamp-test
      assert(c.r == 0 && c.g == 0 && c.b == 0);
    }
  }
  CydLedIn off = {CYD_LED_OFF, 54, 255, 154, false, false};
  const CydRgb16 c = cydLedLevels(off, 0, 0, 0);
  assert(c.r == 0 && c.g == 0 && c.b == 0);
}

static void gammaAndDuty() {
  assert(cydGamma12(0) == 0 && cydGamma12(1) == 0 && cydGamma12(65535) == 4095);
  assert(cydGamma12(65534) >= 4094);
  for (int i = 0; i < 256; i++) assert(cydGamma12((uint16_t)(i * 257)) == CYD_GAMMA12[i]);  // entries exact
  for (int i = 0; i < 256; i++) assert((long)CYD_GAMMA12[i] == lround(4095.0 * pow(i / 255.0, 2.2)));  // the table
  assert(cydGamma12(128 * 257) == 899 && cydGamma12(127 * 257) == 884);
  assert(cydGamma12(128 * 257 + 128) == 906);  // halfway between 899 and 914, rounded
  assert(cydGamma12(32767) == 891);            // halfway between entries 127 (884) and 128 (899)
  uint16_t prev = 0;
  for (uint32_t l = 0; l <= 65535; l++) {
    const uint16_t g = cydGamma12((uint16_t)l);
    assert(g >= prev);
    prev = g;
  }
  // Gains.
  assert(cydApplyGain(1000, 1.0f) == 1000 && cydApplyGain(1000, 0.5f) == 500 && cydApplyGain(3, 0.5f) == 2);
  assert(cydApplyGain(4095, 1.2f) == 4095 && cydApplyGain(3500, 1.25f) == 4095 && cydApplyGain(1000, 0.0f) == 0);
  // ledDuty: active-low inversion.
  assert(cydLedPinDuty(0) == 4095 && cydLedPinDuty(4095) == 0 && cydLedPinDuty(1000) == 3095);
  assert(cydLedPinDuty(5000) == 0 && cydLedPinDuty(1000, false) == 1000);
  assert(cydDiePinDuty(0, 1.0f) == 4095 && cydDiePinDuty(65535, 1.0f) == 0);
  assert(cydDiePinDuty(65535, 0.5f) == 4095 - 2048);
  // Backlight level8 -> duty12.
  assert(cydBacklightDuty12(0) == 0 && cydBacklightDuty12(1) == 16);
  assert(cydBacklightDuty12(128) == 2056 && cydBacklightDuty12(255) == 4095);
  assert(cydPct16(0) == 0 && cydPct16(100) == 65535 && cydPct16(50) == 32768 && cydPct16(-3) == 0);
}

static void severity() {
  // nWins, stale, ghost, lv: a crit stale feed, a crit ghost, a crit waiting feed, and a fresh warn.
  const uint8_t n[] = {2, 2, 0, 1};
  const uint8_t st[] = {1, 0, 0, 0};
  const uint8_t gh[] = {0, 1, 0, 0};
  const uint8_t lv[] = {2, 2, 2, 1};
  assert(cydSeverity(n, st, gh, lv, 4) == 1);
  assert(cydSeverity(n, st, gh, lv, 3) == -1);  // nothing eligible
  assert(cydSeverity(n, st, gh, lv, 0) == -1);
  const uint8_t lv0[] = {0, 0, 0, 0};
  assert(cydSeverity(n, st, gh, lv0, 4) == 0);
  assert(cydLedUsageMode(true, -1) == CYD_LED_OFF && cydLedUsageMode(true, 0) == CYD_LED_OK);
  assert(cydLedUsageMode(true, 1) == CYD_LED_WARN && cydLedUsageMode(true, 2) == CYD_LED_CRIT);
  assert(cydLedUsageMode(false, 2) == CYD_LED_LINK_LOST && cydLedUsageMode(false, -1) == CYD_LED_LINK_LOST);
}

static void pwm() {
  assert(cydPwmPairHz(19531, 19531) == CYD_PWM_HZ);
  assert(cydPwmPairHz(0, 19531) == CYD_PWM_FALLBACK_HZ && cydPwmPairHz(19531, 0) == CYD_PWM_FALLBACK_HZ);
  assert(cydPwmPairHz(0, 0) == 19000u && CYD_PWM_HZ == 19531u);
  assert(80000000u / 4096u == CYD_PWM_HZ);  // the fastest 12-bit rate off the 80 MHz APB clock
}

static void manualHold() {
  bool on = true;
  assert(cydHoldActive(on, 1000, 1000, 30000) && on);
  assert(cydHoldActive(on, 30999, 1000, 30000) && on);
  assert(!cydHoldActive(on, 31000, 1000, 30000) && !on);
  assert(!cydHoldActive(on, 31001, 1000, 30000));  // cleared: stays off
  // Stamped by handleTouch(millis()) after the loop sampled nowMs: held, not ~49 days elapsed. The skew is
  // bounded: up to 999 ms ahead still holds; 1000 ms or more ahead counts as elapsed (fix 2).
  on = true;
  assert(cydHoldActive(on, 995, 1000, 30000) && on);
  assert(cydHoldActive(on, 1000, 1999, 30000) && on);
  assert(!cydHoldActive(on, 1000, 2000, 30000) && !on);
  // Across the wrap.
  const uint32_t s = 0xFFFFF000u;
  on = true;
  assert(cydHoldActive(on, s + 100, s, 30000) && cydHoldActive(on, s + 29999, s, 30000));
  assert(!cydHoldActive(on, s + 30000, s, 30000) && !on);
  on = true;
  assert(cydHoldActive(on, s - 3, s, 30000));
  // Day 6's bug: a stamp 2^31 ms (24.8 days) old read as the future. A set flag left that long now counts as
  // elapsed and clears, wherever the wrap falls.
  on = true;
  assert(!cydHoldActive(on, s + 0x80000000u, s, 30000) && !on);
  on = true;
  assert(!cydHoldActive(on, 0x90000000u, 0x10000000u, 30000) && !on);
}

int main() {
  easing();
  tween();
  snapKey();
  litAndRanges();
  rects();
  upCrossing();
  windows();
  blinkCoalescing();
  valueText();
  digitBoxes();
  critBeat();
  waveforms();
  linkAndBlink();
  quiet();
  gammaAndDuty();
  severity();
  pwm();
  manualHold();
  printf("cyd_motion_test: ok\n");
  return 0;
}
