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
  // Round-2 fix 9: a tickless bar (the layout A roster) takes only its own rows; the same x span either way.
  const CydRect flat = cydBarCellsBox(36, 100, 10, 7, 2, 5, false);
  assert(flat.x == bc.x && flat.w == bc.w && flat.y == 100 && flat.h == 10);
  const CydRect ticked = cydBarCellsBox(36, 100, 10, 7, 2, 5, true);
  assert(ticked.x == bc.x && ticked.y == bc.y && ticked.w == bc.w && ticked.h == bc.h);
  assert(ticked.h - flat.h == 2 * SEG_TICK_BAR_OVERHANG && flat.y - ticked.y == SEG_TICK_BAR_OVERHANG);
  assert(cydRectEmpty(cydBarCellsBox(36, 100, 10, 7, 3, 3, false)));
  // The roster's 6 px bar: 6 scanlines per step instead of 10.
  assert(cydBarCellsBox(84, 40, 6, 3, 0, 20, false).h == 6 && cydBarCellsBox(84, 40, 6, 3, 0, 20).h == 10);
}

// Round-2 fix 5: the label signature hashes what the footer shows, so the paint decision skips a change no
// pixel carries and pushes one that a pixel does.
static uint32_t footerSigFor(const uint8_t* nWins, const uint8_t* stale, const uint8_t* ghost, const uint8_t* lv,
                             int n, bool linkUp, int alerts, const char* hhmm) {
  const CydFooterView v =
      cydFooterView(false, !linkUp, cydSeverity(nWins, stale, ghost, lv, n), alerts, hhmm, 240, n + 1, n,
                    [](const char* s) { return (int)strlen(s) * 7; });
  return cydFooterSig(2166136261u, v);
}

static void paintDecision() {
  const uint32_t frame = 0x1111u, marks = 0x2222u;
  const uint8_t wins[] = {2, 2};
  const uint8_t ghost[] = {0, 0};
  const uint8_t lv[] = {0, 0};
  const uint8_t fresh[] = {0, 0}, oneStale[] = {0, 1}, bothStale[] = {1, 1};
  const uint32_t nominal = footerSigFor(wins, fresh, ghost, lv, 2, true, 0, "14:05");
  // A feed goes stale while another is still fresh: the footer still reads NOMINAL, so nothing is pushed.
  const uint32_t stillNominal = footerSigFor(wins, oneStale, ghost, lv, 2, true, 0, "14:05");
  assert(stillNominal == nominal);
  assert(cydPaintSkip(true, frame, stillNominal, marks, frame, nominal, marks));
  // The last fresh feed goes stale: NOMINAL -> NO FRESH DATA is on the glass, so it pushes.
  const uint32_t noFresh = footerSigFor(wins, bothStale, ghost, lv, 2, true, 0, "14:05");
  assert(noFresh != nominal);
  assert(!cydPaintSkip(true, frame, noFresh, marks, frame, nominal, marks));
  // The alert count is on the glass (2 ALERTS -> 3 ALERTS), and so is its ink (warn -> crit).
  const uint8_t warn[] = {1, 0}, crit[] = {2, 0};
  const uint32_t two = footerSigFor(wins, fresh, ghost, warn, 2, true, 2, "14:05");
  assert(two != footerSigFor(wins, fresh, ghost, warn, 2, true, 3, "14:05"));
  assert(two != footerSigFor(wins, fresh, ghost, crit, 2, true, 2, "14:05"));
  // ...but a level change under NOMINAL is not (the footer stays `dim`), nor is anything under LINK LOST
  // except the clock it prints.
  assert(nominal == footerSigFor(wins, fresh, ghost, warn, 2, true, 0, "14:05"));
  const uint32_t lost = footerSigFor(wins, fresh, ghost, lv, 2, false, 0, "14:05");
  assert(lost != nominal);
  assert(lost == footerSigFor(wins, bothStale, ghost, crit, 2, false, 3, "14:05"));
  assert(lost != footerSigFor(wins, fresh, ghost, lv, 2, false, 0, "14:06"));
  // The other two signatures and the valid flag: any one of them forces the push.
  assert(cydPaintSkip(true, frame, nominal, marks, frame, nominal, marks));
  assert(!cydPaintSkip(false, frame, nominal, marks, frame, nominal, marks));  // nothing valid on the panel
  assert(!cydPaintSkip(true, frame + 1, nominal, marks, frame, nominal, marks));
  assert(!cydPaintSkip(true, frame, nominal, marks + 1, frame, nominal, marks));
  // The footer signature separates its fields: kind, pips, ink and text each change it.
  CydFooterView a = {CYD_FOOT_NOMINAL, 3, CYD_FOOT_INK_DIM, "NOMINAL"};
  CydFooterView b = a;
  const uint32_t base = cydFooterSig(2166136261u, a);
  b.pips = 4;
  assert(cydFooterSig(2166136261u, b) != base);
  b = a;
  b.ink = CYD_FOOT_INK_WARN;
  assert(cydFooterSig(2166136261u, b) != base);
  b = a;
  b.kind = CYD_FOOT_ALERTS;
  assert(cydFooterSig(2166136261u, b) != base);
  b = a;
  b.text[0] = 'M';
  assert(cydFooterSig(2166136261u, b) != base);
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
  // FONT2's widest percent texts (the roster's percent labels are static now; layout A has no value box).
  assert(font2W("999%") == 33 && font2W("999+") == 30);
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

// Day 8 item 1: needs stepping, busy and finishes, on a pending, a started and a committed track.
static void predicates() {
  const uint32_t key = cydTrackKey("claude", "5H", 70, 90, CYD_STATE_NONE);
  const CydTrack rest = cydRestingTrack(key, 58, 70, 90);
  const uint32_t t0 = 5000;
  // A demo tween created at t0 that starts 850 ms later (poll at +150, start at +1000).
  CydTrack pend = cydRetarget(&rest, key, 74, 70, 90, t0, false, false, t0 + 850);
  assert(pend.moving && pend.startMs == t0 + 850 && cydTrackPending(pend, t0));
  assert(cydTrackNeedsStep(pend) && !cydTrackBusy(pend, t0) && !cydTrackBusy(pend, t0 + 849));
  assert(!cydTrackFinishes(pend, t0, false) && cydTrackFinishes(pend, t0, true));  // routine keeps, cancel snaps
  assert(!cydTrackDue(pend, t0 + 849) && !cydTrackOverdue(pend, t0 + 849));
  CydSample s = cydSampleTrack(pend, t0 + 849);
  assert(near(s.shown, 58) && !s.idle && near(s.frac, 0));  // holds the old value until its start
  // Started.
  assert(cydTrackNeedsStep(pend) && cydTrackBusy(pend, t0 + 850) && cydTrackFinishes(pend, t0 + 850, false));
  assert(cydTrackFinishes(pend, t0 + 850, true));
  // Committed.
  CydTrack done = pend;
  assert(cydCommitTrack(done));  // 58 -> 74 crosses wa: the flash flag comes back
  assert(!cydTrackNeedsStep(done) && !cydTrackBusy(done, t0 + 900));
  assert(!cydTrackFinishes(done, t0 + 900, false) && !cydTrackFinishes(done, t0 + 900, true));
  // A cancel snaps the pending track to its target, as a commit does.
  CydTrack cancelled = pend;
  cydCommitTrack(cancelled);
  assert(near(cydSampleTrack(cancelled, t0).shown, 74) && cydSampleTrack(cancelled, t0).idle);
  // An invalid slot is none of the three.
  CydTrack none = rest;
  none.valid = false;
  none.moving = true;
  assert(!cydTrackNeedsStep(none) && !cydTrackBusy(none, t0) && !cydTrackFinishes(none, t0, true));

  // Fable carry-forward 9 on the demo path: a poll that lands while a track is still pending.
  // Same target: the pending tween survives untouched (its start and flash kept).
  CydTrack again = cydRetarget(&pend, key, 74, 70, 90, t0 + 300, false, false, t0 + 1300);
  assert(again.startMs == t0 + 850 && again.flash && near(again.from, 58));
  // A new target: the tween re-forms from what is shown (still the old value), at the new start.
  CydTrack moved = cydRetarget(&pend, key, 84, 70, 90, t0 + 300, false, false, t0 + 1300);
  assert(moved.moving && near(moved.from, 58) && moved.startMs == t0 + 1300 && moved.flash && moved.base == 0);
  // An interrupt mid-tween from 58 -> 74: tweens on from the shown value; the crossing already passed counts.
  CydTrack mid = cydRetarget(&pend, key, 93, 70, 90, t0 + 850 + 225, false, false, t0 + 850 + 225);
  assert(near(mid.from, 58 + 16 * 0.875f, 0.01f) && mid.base == 0 && mid.flash);

  // Day 8 fix 12: fetchDevice's order. Its routine finish commits a started tween before the retarget, so the
  // next tween (here at the 700 ms cap, in the flash tail) eases from the committed target, not from `shown`.
  CydTrack capped = pend;
  const uint32_t capAt = t0 + 850 + 225;  // mid-tween, for the arithmetic; on the device the cap lands after 450 ms
  assert(cydTrackFinishes(capped, capAt, false));
  cydCommitTrack(capped);
  CydTrack after = cydRetarget(&capped, key, 84, 70, 90, capAt, false, false, capAt);
  assert(after.moving && near(after.from, 74) && after.startMs == capAt);

  // Day 8 fix 18: the three predicates across the 2^32 wrap. A tween created just before the wrap starts after it.
  const uint32_t w0 = 0xFFFFFE00u;
  CydTrack wp = cydRetarget(&rest, key, 74, 70, 90, w0, false, false, w0 + 850);
  assert(wp.startMs < w0 && wp.startMs == (uint32_t)(w0 + 850));
  assert(cydTrackPending(wp, w0) && cydTrackPending(wp, w0 + 849) && !cydTrackPending(wp, w0 + 850));
  assert(!cydTrackBusy(wp, w0 + 849) && cydTrackBusy(wp, w0 + 850) && cydTrackBusy(wp, w0 + 2000));
  assert(!cydTrackFinishes(wp, w0 + 849, false) && cydTrackFinishes(wp, w0 + 849, true));
  assert(cydTrackFinishes(wp, w0 + 850, false));
  // Day 8 fix 4: a charge row waiting for its stagger is busy; the same pending tween without a charge is not.
  assert(cydTrackBusy(wp, w0, true) && cydTrackBusy(wp, w0 + 849, true) && !cydTrackBusy(wp, w0, false));
  assert(cydTrackBusy(pend, t0, true) && !cydTrackBusy(done, t0, true) && !cydTrackBusy(none, t0, true));

  // Day 8 fix 18: cydRetargetWindows on a pending track. The dial's target is unchanged (cydRetarget keeps the
  // pending tween), but the other windows' targets moved: the windows re-form from where they are drawn (still
  // their old values, frac 0), the dial still holds its old value, and the up-crossing is kept.
  CydTrack pw = pend;
  pw.nW = 2;
  pw.wSig = 0x1234;
  pw.wFrom[0] = 58;
  pw.wTo[0] = 74;
  pw.wFrom[1] = 20;
  pw.wTo[1] = 30;
  const float pcts[2] = {74, 40};
  CydTrack keptDial = cydRetarget(&pw, key, 74, 70, 90, t0 + 300, false, false, t0 + 1300);
  assert(keptDial.startMs == t0 + 850);
  CydTrack rw = cydRetargetWindows(keptDial, &pw, pcts, 2, 0x1234, t0 + 300, false, t0 + 1300);
  assert(rw.moving && near(rw.from, 58) && near(rw.to, 74) && rw.flash);
  assert(near(rw.wFrom[0], 58) && near(rw.wFrom[1], 20) && near(rw.wTo[1], 40));
  assert(near(cydSampleTrack(rw, t0 + 300).shown, 58));
  // Nothing new (same dial target, same window targets): the pending windows carry on untouched.
  const float same[2] = {74, 30};
  CydTrack rs = cydRetargetWindows(keptDial, &pw, same, 2, 0x1234, t0 + 300, false, t0 + 1300);
  assert(rs.startMs == t0 + 850 && near(rs.wFrom[1], 20) && near(rs.wTo[1], 30));
}

// Day 8 fixes 11 and 18: the pure helpers main.cpp's flash wiring calls.
static void flashGlue() {
  // A flash starts only for an unsnapped commit, with the flash switch on, a live panel, on the page, unmuted.
  assert(cydFlashEligible(false, false, true, true, false));
  assert(!cydFlashEligible(true, false, true, true, false));   // a forced commit (snapped)
  assert(!cydFlashEligible(false, true, true, true, false));   // CYD_SNAP_FLASH
  assert(!cydFlashEligible(false, false, false, true, false)); // no sprite, asleep, under an overlay
  assert(!cydFlashEligible(false, false, true, false, false)); // another page's feed
  assert(!cydFlashEligible(false, false, true, true, true));   // stale, ghost, link down
  // The shared brackets: TEXT > OFF > LEVEL > NONE, whatever the order; the worst level among LEVEL feeds.
  const uint8_t lv[4] = {1, 2, 0, 2};
  const uint8_t r1[2] = {CYD_FLASH_LEVEL, CYD_FLASH_TEXT};
  CydBracket b = cydBracketRole(r1, lv, 2);
  assert(b.role == CYD_FLASH_TEXT && b.level == -1);
  const uint8_t r2[2] = {CYD_FLASH_TEXT, CYD_FLASH_LEVEL};
  assert(cydBracketRole(r2, lv, 2).role == CYD_FLASH_TEXT);
  const uint8_t r3[3] = {CYD_FLASH_LEVEL, CYD_FLASH_OFF, CYD_FLASH_NONE};
  b = cydBracketRole(r3, lv, 3);
  assert(b.role == CYD_FLASH_OFF && b.level == -1);
  const uint8_t r4[3] = {CYD_FLASH_LEVEL, CYD_FLASH_LEVEL, CYD_FLASH_NONE};  // warn + crit: crit
  b = cydBracketRole(r4, lv, 3);
  assert(b.role == CYD_FLASH_LEVEL && b.level == 2);
  const uint8_t r5[4] = {CYD_FLASH_LEVEL, CYD_FLASH_NONE, CYD_FLASH_LEVEL, CYD_FLASH_NONE};  // warn + nominal
  b = cydBracketRole(r5, lv, 4);
  assert(b.role == CYD_FLASH_LEVEL && b.level == 1);
  const uint8_t r6[2] = {CYD_FLASH_NONE, CYD_FLASH_NONE};
  b = cydBracketRole(r6, lv, 2);
  assert(b.role == CYD_FLASH_NONE && b.level == -1);
  assert(cydBracketRole(r6, lv, 0).role == CYD_FLASH_NONE);
}

// Day 8 fix 9: a payload that moves the logical page, followed by feed identity.
static void pageMoves() {
  assert(!cydPageMoved(-2, "", -1, ""));         // first data: not a page entry (the self-test covers boot)
  assert(!cydPageMoved(-1, "", -2, ""));         // into cold start: no page drawn
  assert(!cydPageMoved(-1, "", -1, ""));         // the roster stays the roster
  assert(cydPageMoved(-1, "", 0, "claude"));     // the roster shrank to one feed
  assert(cydPageMoved(0, "claude", -1, ""));     // a pinned single feed became a roster
  assert(!cydPageMoved(0, "claude", 2, "claude"));  // a reorder that keeps the feed keeps its page
  assert(cydPageMoved(1, "claude", 1, "codex"));    // the selected feed went: the same slot, another feed
  assert(!cydPageMoved(0, nullptr, 0, ""));
}

// Day 8 item 2: the flash phase function, and its end.
static void flashPhases() {
  struct Row {
    int32_t ms;
    int phase;
    uint8_t role;
  };
  const Row rows[] = {
      {0, -1, CYD_FLASH_NONE},       {449, -1, CYD_FLASH_NONE},   {450, 0, CYD_FLASH_TEXT},
      {509, 0, CYD_FLASH_TEXT},      {510, 1, CYD_FLASH_OFF},     {569, 1, CYD_FLASH_OFF},
      {570, 2, CYD_FLASH_TEXT},      {629, 2, CYD_FLASH_TEXT},    {630, 3, CYD_FLASH_LEVEL},
      {689, 3, CYD_FLASH_LEVEL},     {690, 4, CYD_FLASH_NONE},    {5000, 4, CYD_FLASH_NONE},
      {-5, -1, CYD_FLASH_NONE},
  };
  for (unsigned k = 0; k < sizeof(rows) / sizeof(rows[0]); k++) {
    assert(cydFlashPhase(rows[k].ms) == rows[k].phase);
    assert(cydFlashRole(cydFlashPhase(rows[k].ms)) == rows[k].role);
  }
  assert(CYD_FLASH_END_MS == 690);
  // Marks: text and off override; the level phase draws the marks' own colours (only the brackets differ).
  assert(cydFlashMarkInk(CYD_FLASH_TEXT) == CYD_FLASH_TEXT && cydFlashMarkInk(CYD_FLASH_OFF) == CYD_FLASH_OFF);
  assert(cydFlashMarkInk(CYD_FLASH_LEVEL) == CYD_FLASH_NONE && cydFlashMarkInk(CYD_FLASH_NONE) == CYD_FLASH_NONE);
  // Timed from the tween's start, across the 2^32 wrap.
  const uint32_t w0 = 0xFFFFFF00u;
  assert(cydFlashRoleAt(w0 + 449, w0) == CYD_FLASH_NONE && cydFlashRoleAt(w0 + 450, w0) == CYD_FLASH_TEXT);
  assert((uint32_t)(w0 + 510) < w0 && cydFlashRoleAt(w0 + 510, w0) == CYD_FLASH_OFF);
  assert(cydFlashRoleAt(w0 + 690, w0) == CYD_FLASH_NONE);
  // The LED double blink (Day 7) runs the same four 60 ms phases from its own start.
  assert(cydBlinkPhase(0) == CYD_BLINK_ON && cydBlinkPhase(60) == CYD_BLINK_OFF && cydBlinkPhase(120) == CYD_BLINK_ON);
  assert(cydBlinkPhase(180) == CYD_BLINK_STATE);
}

// Day 8 item 3: the roster stagger, the 50 ms rule, and a charge from 0.
static void charge() {
  for (int k = 0; k < 8; k++) {
    assert(cydChargeRowStart(k) == (uint32_t)(30 * k));
    assert(cydChargeRowEnd(k) == (uint32_t)(450 + 30 * k));
  }
  assert(cydChargeRowEnd(7) == 660);  // 8 rows finish at 660 ms
  // Day 8 fix 7: §4's "any case over 33 ms" makes roster entry static, whatever the fallback cadence.
  assert(cydRosterChargeOn(1, 33) && !cydRosterChargeOn(1, 40) && !cydRosterChargeOn(1, 50));
  assert(!cydRosterChargeOn(1, 66) && !cydRosterChargeOn(0, 33));
  // Day 8 fix 8: page entry is static when its page's snap switch is set (detail: CYD_SNAP_DIAL, roster:
  // CYD_SNAP_ROSTER), and the roster also when its charge is off.
  assert(cydEntryChargeOn(false, 1, 33, 0, 0) && !cydEntryChargeOn(false, 1, 33, 1, 0));
  assert(cydEntryChargeOn(false, 0, 50, 0, 1));  // detail entry ignores the roster's switches and cadence
  assert(cydEntryChargeOn(true, 1, 33, 1, 0) && !cydEntryChargeOn(true, 1, 33, 0, 1));
  assert(!cydEntryChargeOn(true, 0, 33, 0, 0) && !cydEntryChargeOn(true, 1, 50, 0, 0));
  // This build, whatever its cadence and switches (the configured result, not an unconditional "on").
  assert(cydEntryChargeOn(true, CYD_ROSTER_CHARGE, CYD_STEP_MS, CYD_SNAP_DIAL, CYD_SNAP_ROSTER) ==
         (CYD_SNAP_ROSTER == 0 && CYD_ROSTER_CHARGE != 0 && CYD_STEP_MS <= 33u));
  assert(cydEntryChargeOn(false, CYD_ROSTER_CHARGE, CYD_STEP_MS, CYD_SNAP_DIAL, CYD_SNAP_ROSTER) == (CYD_SNAP_DIAL == 0));
  // Day 8 fix 6: one stagger row per feed (layout A is one row per feed): eight feeds finish at 660 ms.
  assert(cydChargeRowEnd(7) == 660 && cydChargeRowStart(3) == 90);

  const uint32_t key = cydTrackKey("claude", "5H", 70, 90, CYD_STATE_NONE);
  const uint32_t t0 = 2000;
  CydTrack t = cydRestingTrack(key, 93, 70, 90);
  t.nW = 2;
  t.wTo[0] = 93;
  t.wTo[1] = 37;
  t.wFrom[0] = 93;
  t.wFrom[1] = 37;
  bool charged = false;
  assert(!cydChargeTrack(t, 0, t0 + 60, &charged) && charged);  // row 2 of a roster
  assert(t.moving && near(t.from, 0) && near(t.to, 93) && !t.flash && t.base == 0);
  assert(cydTrackPending(t, t0) && near(cydSampleTrack(t, t0).shown, 0));  // the zero frame
  assert(near(cydSampleTrack(t, t0 + 60 + 225).shown, 93 * 0.875f, 0.01f));
  assert(cydTrackDue(t, t0 + 60 + 450) && !cydTrackDue(t, t0 + 60 + 449));
  assert(near(cydWindowShown(t, cydSampleTrack(t, t0 + 100), 1, 37), 37));  // other windows rest (detail)
  CydTrack bars = t;
  cydChargeWindows(bars);  // the roster: every bar of the feed charges
  assert(near(cydWindowShown(bars, cydSampleTrack(bars, t0), 1, 37), 0));
  assert(near(cydWindowShown(bars, cydSampleTrack(bars, t0 + 60 + 225), 1, 37), 37 * 0.875f, 0.01f));
  assert(near(cydWindowShown(bars, cydSampleTrack(bars, t0 + 60 + 450), 1, 37), 37));
  assert(!cydCommitTrack(t));  // a charge to crit never flashes
  // A moving track commits first, and its up-crossing is reported (the caller blinks).
  const CydTrack rest = cydRestingTrack(key, 58, 70, 90);
  CydTrack mv = cydRetarget(&rest, key, 74, 70, 90, t0, false, false, t0);
  assert(cydChargeTrack(mv, 0, t0 + 100, &charged) && charged && near(mv.to, 74) && !mv.flash);
  // Day 8 fix 18: a pending demo up-crossing (58 -> 74, starting later) is committed by the charge, and its
  // crossing reported; the charge then runs from 0 to the committed target.
  CydTrack pd = cydRetarget(&rest, key, 74, 70, 90, t0, false, false, t0 + 850);
  assert(cydTrackPending(pd, t0) && pd.flash);
  assert(cydChargeTrack(pd, 0, t0 + 10, &charged) && charged);
  assert(pd.moving && near(pd.from, 0) && near(pd.to, 74) && pd.startMs == t0 + 10 && !pd.flash);
  // Nothing to charge: a target of 0, or no track.
  CydTrack z = cydRestingTrack(key, 0, 70, 90);
  assert(!cydChargeTrack(z, 0, t0, &charged) && !charged && !z.moving);
  CydTrack inv = z;
  inv.valid = false;
  assert(!cydChargeTrack(inv, 0, t0, &charged) && !charged);
}

// Day 8 items 5 and 6: story time, the pin window, the demo poll grid and the tween start.
static void showreelClock() {
  const int64_t d0 = 1763700000000LL;  // a 2025 epoch in ms: 41 bits
  // Story time and the pin window.
  assert(cydStoryMs(d0 + 3999, d0) == 3999 && !cydPinWindow(3999));
  assert(cydStoryMs(d0 + 4000, d0) == 4000 && cydPinWindow(4000));
  assert(cydPinWindow(43999) && !cydPinWindow(44000));
  assert(cydStoryMs(d0 + 64000, d0) == 0 && cydStoryPass(d0 + 64000, d0) == 1);  // the wrap
  assert(cydStoryMs(d0 + 64000 + 4000, d0) == 4000 && cydStoryPass(d0 + 63999, d0) == 0);
  assert(cydStoryMs(d0 - 1, d0) == -1);  // before `do`: not started
  const CydPinPark none = cydPinParkNone();
  assert(!cydPinActive(d0 + 3999, d0, none, false) && cydPinActive(d0 + 4000, d0, none, false));
  assert(cydPinActive(d0 + 43999, d0, none, false) && !cydPinActive(d0 + 44000, d0, none, false));
  assert(cydPinActive(d0 + 64000 * 5 + 10000, d0, none, false));
  assert(!cydPinActive(d0 + 10000, d0, none, true));  // a manual hold
  assert(!cydPinActive(d0 + 10000, 0, none, false));  // no `do`: no showreel
  assert(!cydPinActive(d0 - 60000, d0, none, false));

  // Day 8 fix 1: the park, keyed to (origin, pass). A tap parks every pass whose 4-44 s window its 30 s hold
  // touches: a tap inside the window, or a hold still running when the window opens.
  const uint32_t hold = 30000;
  // A tap at t = 10 s parks this pass; the next pass pins again.
  CydPinPark k = cydPinParkTap(none, d0 + 10000, d0, hold);
  assert(k.origin == d0 && k.lo == 0 && k.hi == 0);
  assert(!cydPinActive(d0 + 40001, d0, k, false) && cydPinActive(d0 + 64000 + 4000, d0, k, false));
  // t = 1 s and t = 3.9 s: the hold runs into the window, so this pass is parked (no pin snapping in at 31 s).
  k = cydPinParkTap(none, d0 + 1000, d0, hold);
  assert(k.lo == 0 && k.hi == 0 && !cydPinActive(d0 + 31001, d0, k, false));
  k = cydPinParkTap(none, d0 + 3900, d0, hold);
  assert(k.lo == 0 && k.hi == 0 && !cydPinActive(d0 + 33901, d0, k, false));
  // A tap before 4 s whose hold ends before 4 s parks nothing.
  k = cydPinParkTap(none, d0 + 1000, d0, 2000);
  assert(k.hi < k.lo && cydPinActive(d0 + 4000, d0, k, false));
  k = cydPinParkTap(none, d0 + 1000, d0, 3000);  // the hold ends exactly at 4 s: the window opens unheld
  assert(k.hi < k.lo);
  // t = 40 s: the hold runs to the next pass's t = 6 s, so both passes are parked (no pin at the next t = 6 s).
  k = cydPinParkTap(none, d0 + 40000, d0, hold);
  assert(k.lo == 0 && k.hi == 1 && !cydPinActive(d0 + 64000 + 6001, d0, k, false));
  assert(cydPinActive(d0 + 128000 + 4000, d0, k, false));
  // t = 50 s: this pass's window is over; the hold reaches the next pass's t = 16 s, so that pass is parked.
  k = cydPinParkTap(none, d0 + 50000, d0, hold);
  assert(k.lo == 1 && k.hi == 1 && !cydPinActive(d0 + 64000 + 16001, d0, k, false));
  assert(cydPinActive(d0 + 128000 + 4000, d0, k, false));
  // Taps merge: a later tap in the same pass widens the range; one passes later replaces it.
  k = cydPinParkTap(cydPinParkTap(none, d0 + 10000, d0, hold), d0 + 40000, d0, hold);
  assert(k.lo == 0 && k.hi == 1);
  k = cydPinParkTap(k, d0 + 64000 * 3 + 10000, d0, hold);
  assert(k.lo == 3 && k.hi == 3);
  // An origin change (a new take) clears the override: the old park never applies to the new `do`.
  k = cydPinParkTap(none, d0 + 10000, d0, hold);
  const int64_t d1 = d0 + 5000;
  assert(!cydPinParked(k, d1, 0) && cydPinActive(d1 + 10000, d1, k, false));
  k = cydPinParkTap(k, d1 + 20000, d1, hold);
  assert(k.origin == d1 && k.lo == 0 && k.hi == 0);
  // No `do`: nothing parked, nothing pins.
  assert(cydPinParkTap(none, d0 + 10000, 0, hold).hi < 0);
  // serverNow before `do`: a tap 10 s early holds into pass 0's window (parked); one 60 s early parks nothing.
  k = cydPinParkTap(none, d0 - 10000, d0, hold);
  assert(k.lo == 0 && k.hi == 0 && !cydPinActive(d0 + 15000, d0, k, false));
  k = cydPinParkTap(none, d0 - 60000, d0, hold);
  assert(k.hi < k.lo && cydPinActive(d0 + 4000, d0, k, false));
  // The loop's sample: a hold running while t is inside the window parks the pass (outside it, nothing).
  k = cydPinParkHeld(none, d0 + 64000 + 4000, d0, true);
  assert(k.lo == 1 && k.hi == 1 && !cydPinActive(d0 + 64000 + 20000, d0, k, false));
  assert(cydPinParkHeld(none, d0 + 2000, d0, true).hi < 0);
  assert(cydPinParkHeld(none, d0 + 10000, d0, false).hi < 0);
  assert(cydPinParkHeld(none, d0 - 1000, d0, true).hi < 0);

  // Demo polls: do + 8000k + 150, the next k, strictly after now and the last slot.
  assert(cydDemoNextPoll(d0, d0, 0) == d0 + 150);
  assert(cydDemoNextPoll(d0 + 150, d0, 0) == d0 + 8150);  // exactly on a slot: the next one
  assert(cydDemoNextPoll(d0 + 149, d0, 0) == d0 + 150);
  assert(cydDemoNextPoll(d0 + 7000, d0, 0) == d0 + 8150);
  assert(cydDemoNextPoll(d0 + 8100, d0, d0 + 8150) == d0 + 16150);  // a wobble back never repeats a slot
  assert(cydDemoNextPoll(d0 - 3000, d0, 0) == d0 + 150);  // `do` in the future: its first slot
  assert(cydDemoNextPoll(d0 - 9000, d0, 0) == d0 - 7850);
  const int64_t big = d0 + 64000LL * 1000000 + 8000 * 3 + 200;  // a large epoch, deep in the story
  assert(cydDemoNextPoll(big, d0, 0) == d0 + 64000LL * 1000000 + 8000 * 4 + 150);
  assert(cydDemoWaitMs(d0 + 8150, d0 + 8000) == 150 && cydDemoWaitMs(d0, d0 + 5) == 0);
  assert(cydDemoWaitMs(d0 + 100000, d0) == 16000);  // capped at two steps

  // The tween start: do + 8000·global(e) + 1000, global counting up to 500 ms early as the next step.
  assert(cydShowreelGlobal(d0 + 8150, d0) == 1 && cydShowreelGlobal(d0 + 7500, d0) == 1);
  assert(cydShowreelGlobal(d0 + 7499, d0) == 0 && cydShowreelGlobal(d0 - 20000, d0) == 0);  // never below 0
  assert(cydDemoTweenStart(d0 + 8150, d0) == d0 + 9000);
  assert(cydDemoTweenStart(d0 + 24150, d0) == d0 + 25000);
  assert(cydDemoStartDelay(d0 + 9000, d0 + 8200) == 800);  // landed at +200: waits 800 ms
  assert(cydDemoStartDelay(d0 + 9000, d0 + 9300) == 0);    // landed after the start: at once
  assert(cydDemoStartDelay(d0 + 9000, d0 + 9000) == 0);
  // `do` in the future: global 0, so the start is do + 1000; the wait is capped at 1.5 s, as the phone caps it.
  assert(cydDemoTweenStart(d0 - 3000, d0) == d0 + 1000);
  assert(cydDemoStartDelay(cydDemoTweenStart(d0 - 3000, d0), d0 - 3000) == 1500);
  // Day 8 fix 18: the 500 ms early boundary. At d0 + 7500 the poll counts as step 1 (start d0 + 9000: 1500 ms,
  // at the cap); 1 ms earlier it is step 0, whose start (d0 + 1000) has passed: at once.
  assert(cydDemoTweenStart(d0 + 7500, d0) == d0 + 9000 && cydDemoStartDelay(d0 + 9000, d0 + 7500) == 1500);
  assert(cydDemoTweenStart(d0 + 7499, d0) == d0 + 1000);
  assert(cydDemoStartDelay(cydDemoTweenStart(d0 + 7499, d0), d0 + 7499) == 0);
  // A large epoch: exact in 64-bit.
  assert(cydDemoTweenStart(big, d0) == d0 + 64000LL * 1000000 + 8000 * 3 + 1000);
  assert(cydDemoStartDelay(cydDemoTweenStart(big, d0), big) == 800);
  assert(cydFloorDiv(-1, 8000) == -1 && cydFloorDiv(-8000, 8000) == -1 && cydFloorDiv(7999, 8000) == 0);
  assert(cydFloorMod(-1, 64000) == 63999);
}

// Day 8 item 7.5: what an ArduinoOTA error does to fwResult.
static void fwResults() {
  assert(!cydOtaErrorWritesResult(false, ""));        // refused before onStart: nothing
  assert(!cydOtaErrorWritesResult(false, "ok"));
  assert(cydOtaErrorWritesResult(true, ""));          // a transfer that took the panel failed
  assert(cydOtaErrorWritesResult(true, nullptr));
  assert(!cydOtaErrorWritesResult(true, "ok"));       // an undelivered boot-check result stays
  assert(!cydOtaErrorWritesResult(true, "rolled-back"));
  assert(!cydOtaErrorWritesResult(true, "err:auth")); // an undelivered web-update result stays
  assert(!cydOtaErrorWritesResult(true, "err:too-big"));
  assert(cydOtaErrorWritesResult(true, "err:ota-receive"));  // an older ArduinoOTA result is replaced
}

int main() {
  easing();
  tween();
  snapKey();
  litAndRanges();
  rects();
  paintDecision();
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
  predicates();
  flashPhases();
  charge();
  showreelClock();
  flashGlue();
  pageMoves();
  fwResults();
  printf("cyd_motion_test: ok\n");
  return 0;
}
