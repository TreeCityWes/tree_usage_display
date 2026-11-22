// CYD motion and rear LED (spec-final §4 and §5): the pure arithmetic behind the data-change tween, the
// dirty-rect ranges, the LED waveforms, the gamma table and the PWM fallback. Kept free of TFT_eSPI and
// Arduino so a host test can check it (firmware/tests/cyd_motion_test.cpp). main.cpp does the drawing,
// the timers and the wiring.
//
// The tween mirrors the phone's src/lib/motion.ts (retarget, sampleTrack, levelIndex), with local
// millis()-style uint32 times compared by elapsed difference, so no uptime wraps them.
#pragma once
#include <math.h>
#include <stdint.h>
#include <string.h>
#include "segments.h"
#include "cyd_layout.h"

// ---- §4 timing and the frame-budget constants (Day 7 gate). Override with -D after the bench.
#ifndef CYD_TWEEN_MS
#define CYD_TWEEN_MS 450u           // one timing rule: shown eases to the target over 450 ms
#endif
#ifndef CYD_STEP_MS
#define CYD_STEP_MS 33u             // sampler period; 50 if the bench shows a case over 33 ms
#endif
#ifndef CYD_STEP_SNAP_MS
#define CYD_STEP_SNAP_MS 50u        // a single step (draw + push) slower than this snaps its tween
#endif
#ifndef CYD_ANIM_DEADLINE_MS
#define CYD_ANIM_DEADLINE_MS 700u   // hard deadline: 700 ms after a tween starts, snap and push once
#endif
#ifndef CYD_POLL_DEFER_MS
#define CYD_POLL_DEFER_MS 700u      // a due poll waits for animBusy() at most this long in total
#endif
#ifndef CYD_ROSTER_CHARGE
#define CYD_ROSTER_CHARGE 1         // Day 8: 0 makes roster page entry static (no charge)
#endif
// Per-effect snap switches: 1 turns that effect into a snap (the bench's "still over 50 ms" outcome).
#ifndef CYD_SNAP_DIAL
#define CYD_SNAP_DIAL 0             // detail dial + digits tween
#endif
#ifndef CYD_SNAP_ROSTER
#define CYD_SNAP_ROSTER 0           // roster bars + digits tween
#endif
#ifndef CYD_SNAP_FLASH
#define CYD_SNAP_FLASH 0            // Day 8 on-screen up-crossing flash
#endif
#ifndef CYD_FLASH_PHASE_MS
#define CYD_FLASH_PHASE_MS 60u      // the up-crossing's four phases: on, off, on, back to state
#endif
#define CYD_FLASH_MS (4u * CYD_FLASH_PHASE_MS)

// ---- Easing and levels -----------------------------------------------------------------------------

static inline float cydEaseOutCubic(float t) {
  const float c = t < 0.0f ? 0.0f : (t > 1.0f ? 1.0f : t);
  const float k = 1.0f - c;
  return 1.0f - k * k * k;
}

// Math.round (half up), which is how the phone and the server round a reading.
static inline int cydRound(float p) { return (int)floorf(p + 0.5f); }

// The level a value draws at: 0 ok, 1 warn, 2 crit, from the rounded value (the server's `lv` rule).
static inline uint8_t cydLevelIndex(float p, int wa, int ca) {
  const int r = cydRound(p);
  if (r >= ca) return 2;
  if (r >= wa) return 1;
  return 0;
}

// ---- Track key: feed id + dial window code + thresholds + feed state (motion.ts keys on the same, so a new
// worst window, new thresholds or a recovery from stale arrive under a new key and snap). FNV-1a.
static inline uint32_t cydFnv(uint32_t h, const void* data, size_t n) {
  const uint8_t* p = (const uint8_t*)data;
  for (size_t i = 0; i < n; i++) {
    h ^= p[i];
    h *= 16777619u;
  }
  return h;
}
static inline uint32_t cydFnvStr(uint32_t h, const char* s) {
  if (s) h = cydFnv(h, s, strlen(s));
  return cydFnv(h, "|", 1);  // separator, so ("ab","c") and ("a","bc") differ
}
static inline uint32_t cydTrackKey(const char* id, const char* code, int wa, int ca, uint8_t state) {
  uint32_t h = 2166136261u;
  h = cydFnvStr(h, id);
  h = cydFnvStr(h, code);
  const int32_t v[3] = {wa, ca, state};
  return cydFnv(h, v, sizeof(v));
}

// ---- One animated value -------------------------------------------------------------------------------
// A resting track has moving = false. A moving track holds `from` until startMs (a Day 8 demo start may lie
// in the future), eases to `to` over CYD_TWEEN_MS, then commits.
struct CydTrack {
  uint32_t key;
  bool valid;    // false = no track yet (the first reading of a key snaps)
  bool moving;
  float from, to;
  uint32_t startMs;
  int16_t wa, ca;
  uint8_t base;  // the lowest level drawn since the last commit (an interrupting poll compares against it)
  bool flash;    // the tween ends with an up-crossing: LED double blink (Day 7) and screen flash (Day 8)
  // Every window of the feed rides this track (§4: every segment and cell follows `shown`): window k eases
  // from wFrom[k] to wTo[k] on the track's eased fraction, so the non-dial bars move with the dial. wSig is
  // the window set (codes, in order); a changed set snaps the windows. nW 0 = none recorded.
  uint8_t nW;
  uint32_t wSig;
  float wFrom[3], wTo[3];
};

static inline CydTrack cydRestingTrack(uint32_t key, float to, int wa, int ca) {
  CydTrack t;
  t.key = key;
  t.valid = true;
  t.moving = false;
  t.from = to;
  t.to = to;
  t.startMs = 0;
  t.wa = (int16_t)wa;
  t.ca = (int16_t)ca;
  t.base = cydLevelIndex(to, wa, ca);
  t.flash = false;
  t.nW = 0;
  t.wSig = 0;
  for (int k = 0; k < 3; k++) t.wFrom[k] = t.wTo[k] = 0.0f;
  return t;
}

// Resting at the target keeps the windows, now resting at their own targets.
static inline void cydRestWindows(CydTrack& t) {
  for (int k = 0; k < 3; k++) t.wFrom[k] = t.wTo[k];
}

// Whether the track's start is still ahead of nowMs (signed: a start is never more than seconds away).
static inline bool cydTrackPending(const CydTrack& t, uint32_t nowMs) {
  return t.moving && (int32_t)(nowMs - t.startMs) < 0;
}
// Milliseconds since the tween started; 0 while pending or resting.
static inline uint32_t cydTrackElapsed(const CydTrack& t, uint32_t nowMs) {
  if (!t.moving || cydTrackPending(t, nowMs)) return 0;
  return nowMs - t.startMs;
}
// A moving track whose 450 ms have run out: commit it.
static inline bool cydTrackDue(const CydTrack& t, uint32_t nowMs) {
  return t.moving && !cydTrackPending(t, nowMs) && cydTrackElapsed(t, nowMs) >= CYD_TWEEN_MS;
}
// Past the hard deadline (the loop was held up): snap and push once.
static inline bool cydTrackOverdue(const CydTrack& t, uint32_t nowMs) {
  return t.moving && !cydTrackPending(t, nowMs) && cydTrackElapsed(t, nowMs) >= CYD_ANIM_DEADLINE_MS;
}

// Where a track is at nowMs (sampleTrack in motion.ts, without the Day 7-absent self-test and flash).
struct CydSample {
  float shown;   // what the marks follow (a float during a tween)
  int value;     // the integer the digits draw
  int minCells;  // digit cells to reserve: the larger end during a tween, the target's at rest
  int wide;      // the widest value drawn until the track settles (row labels keep one width)
  uint8_t level; // the level of `shown`: colour changes as the needle passes a tick
  bool idle;     // settled
  float frac;    // the eased fraction (0 while pending, 1 at rest): the other windows follow it
};

static inline CydSample cydSampleTrack(const CydTrack& t, uint32_t nowMs) {
  CydSample s;
  const int target = cydRound(t.to);
  s.shown = t.to;
  s.value = target;
  s.minCells = cydDigitCells(target, false);
  s.wide = target;
  s.level = cydLevelIndex(t.to, t.wa, t.ca);
  s.idle = true;
  s.frac = 1.0f;
  if (!t.moving || cydTrackDue(t, nowMs)) return s;
  const int fromR = cydRound(t.from);
  s.idle = false;
  s.wide = fromR > target ? fromR : target;
  const int fc = cydDigitCells(fromR, false);
  if (fc > s.minCells) s.minCells = fc;
  if (cydTrackPending(t, nowMs)) {
    s.frac = 0.0f;
  } else {
    s.frac = cydEaseOutCubic((float)cydTrackElapsed(t, nowMs) / (float)CYD_TWEEN_MS);
  }
  s.shown = t.from + (t.to - t.from) * s.frac;
  s.value = cydRound(s.shown);
  s.level = cydLevelIndex(s.shown, t.wa, t.ca);
  return s;
}

// Window k of the track's feed at sample s: wFrom + (wTo - wFrom) * ease(t), the dial's own fraction. `rest`
// is the window's static percent; a track that does not describe that window (no window k, or a target that
// is not `rest`) draws `rest`.
static inline float cydWindowShown(const CydTrack& t, const CydSample& s, int k, int rest) {
  if (!t.valid || k < 0 || k >= t.nW || cydRound(t.wTo[k]) != rest) return (float)rest;
  return t.wFrom[k] + (t.wTo[k] - t.wFrom[k]) * s.frac;
}

// The window set's signature: codes in order (a changed set or order snaps the windows).
static inline uint32_t cydWindowSig(const char* const* codes, int n) {
  uint32_t h = 2166136261u;
  for (int k = 0; k < n; k++) h = cydFnvStr(h, codes[k]);
  const int32_t nn = n;
  return cydFnv(h, &nn, sizeof(nn));
}

// The level floor an up-crossing is judged against: the lower of the committed level (the target's for a
// resting or due track, else the lowest level drawn since the last commit) and the level shown now.
static inline uint8_t cydCrossBase(const CydTrack& prev, float shownNow, int wa, int ca, uint32_t nowMs) {
  const uint8_t committed = (!prev.moving || cydTrackDue(prev, nowMs)) ? cydLevelIndex(prev.to, wa, ca) : prev.base;
  const uint8_t fromLv = cydLevelIndex(shownNow, wa, ca);
  return committed < fromLv ? committed : fromLv;
}

// The track after a new reading (retarget in motion.ts):
//   - no track, a new key, or snap: rest at the target;
//   - the same target: keep the running track;
//   - otherwise tween from what is shown now, starting at startAtMs or now, whichever is later (pass nowMs
//     for "now"; Day 8's demo start passes do + 8000k + 1000 in local ms).
// flash = an up-crossing against the lowest level drawn since the last commit, never for a muted feed.
static inline CydTrack cydRetarget(const CydTrack* prev, uint32_t key, float to, int wa, int ca, uint32_t nowMs,
                                   bool snap, bool muted, uint32_t startAtMs) {
  if (!prev || !prev->valid || prev->key != key || snap) return cydRestingTrack(key, to, wa, ca);
  if (prev->to == to) return *prev;
  const float from = cydSampleTrack(*prev, nowMs).shown;
  if (from == to) return cydRestingTrack(key, to, wa, ca);
  CydTrack t;
  t.key = key;
  t.valid = true;
  t.moving = true;
  t.from = from;
  t.to = to;
  t.startMs = (int32_t)(startAtMs - nowMs) > 0 ? startAtMs : nowMs;
  t.wa = (int16_t)wa;
  t.ca = (int16_t)ca;
  t.base = cydCrossBase(*prev, from, wa, ca, nowMs);
  t.flash = !muted && cydLevelIndex(to, wa, ca) > t.base;
  t.nW = prev->nW;
  t.wSig = prev->wSig;
  for (int k = 0; k < 3; k++) t.wFrom[k] = t.wTo[k] = prev->wTo[k];
  return t;
}

// A snapped retarget (a snap switch, no sprite, quiet hours, the reset countdown) lands at rest, but the LED
// still blinks for an up-crossing: the same key, not muted, and the target's level above min(committed level,
// level of shown). A new key never reports one, and the caller passes no prev on a relink.
static inline bool cydSnapUpCrossing(const CydTrack* prev, uint32_t key, float to, int wa, int ca, uint32_t nowMs,
                                     bool muted) {
  if (muted || !prev || !prev->valid || prev->key != key) return false;
  const float shown = cydSampleTrack(*prev, nowMs).shown;
  return cydLevelIndex(to, wa, ca) > cydCrossBase(*prev, shown, wa, ca, nowMs);
}

// The windows after a new reading, for t = cydRetarget(prev, ...) of the same reading. pcts are the feed's
// window percents in payload order (n <= 3, the dial window among them), wSig their signature.
//   - snap, no prev, a new key, or a changed window set: the windows rest at their targets;
//   - otherwise each window tweens from where it is drawn now to its new percent on t's fraction. If t would
//     not move (the dial's target is unchanged, or it already shows it) but another window changed, t
//     becomes a tween whose dial holds still, so those windows still ease (a running track restarts from
//     what is shown, keeping its up-crossing).
static inline CydTrack cydRetargetWindows(CydTrack t, const CydTrack* prev, const float* pcts, int n, uint32_t wSig,
                                          uint32_t nowMs, bool snap, uint32_t startAtMs) {
  if (n > 3) n = 3;
  if (n < 0) n = 0;
  const bool keep = !snap && t.valid && prev && prev->valid && prev->key == t.key && prev->wSig == wSig && prev->nW == n;
  float cur[3] = {0.0f, 0.0f, 0.0f};
  bool targetsMoved = false, anyOff = false;
  if (keep) {
    const float pf = cydSampleTrack(*prev, nowMs).frac;
    for (int k = 0; k < n; k++) {
      cur[k] = prev->wFrom[k] + (prev->wTo[k] - prev->wFrom[k]) * pf;
      if (prev->wTo[k] != pcts[k]) targetsMoved = true;
      if (cur[k] != pcts[k]) anyOff = true;
    }
  }
  CydTrack out = t;
  out.nW = (uint8_t)n;
  out.wSig = wSig;
  for (int k = 0; k < 3; k++) out.wFrom[k] = out.wTo[k] = k < n ? pcts[k] : 0.0f;
  if (!keep) return out;
  const bool continued = prev->to == t.to;  // cydRetarget kept prev as it was (resting or running)
  if (continued && !targetsMoved) {
    for (int k = 0; k < 3; k++) {  // nothing new: the running windows carry on untouched
      out.wFrom[k] = prev->wFrom[k];
      out.wTo[k] = prev->wTo[k];
    }
    return out;
  }
  const bool fresh = !continued && t.moving;  // cydRetarget started a new tween at nowMs (or startAtMs)
  if (!fresh) {
    if (!(continued ? targetsMoved : anyOff)) return out;  // the dial rests and so do the windows
    const bool running = prev->moving && !cydTrackDue(*prev, nowMs);
    const float shown = cydSampleTrack(*prev, nowMs).shown;
    out.moving = true;
    out.from = continued ? shown : out.to;
    out.startMs = (int32_t)(startAtMs - nowMs) > 0 ? startAtMs : nowMs;
    out.base = running ? cydCrossBase(*prev, shown, t.wa, t.ca, nowMs) : cydLevelIndex(out.to, t.wa, t.ca);
    out.flash = continued && running && prev->flash;
  }
  for (int k = 0; k < n; k++) out.wFrom[k] = cur[k];
  return out;
}

// Commit (at 450 ms, at the deadline, or on a snap): rest at the target. Returns whether the tween ended
// with an up-crossing (the LED blink trigger and the Day 8 flash hook). A resting track returns false.
static inline bool cydCommitTrack(CydTrack& t) {
  if (!t.moving) return false;
  const bool up = t.flash;
  t.moving = false;
  t.from = t.to;
  t.startMs = 0;
  t.base = cydLevelIndex(t.to, t.wa, t.ca);
  t.flash = false;
  cydRestWindows(t);
  return up;
}

// ---- Day 8: the three animation predicates -------------------------------------------------------------
// A demo tween is created up to ~1 s before it starts (its startMs lies ahead), so "moving" splits three ways:
//   needs stepping  moving, pending included: the step loop keeps running so it wakes when the start arrives;
//   busy            started and moving, or a page-entry charge row (charging) still waiting for its stagger: rule
//                   3's poll deferral, and the only tracks the 50 ms step snap hits. A charge's zero frame is
//                   already on screen, so a poll must not snap its pending rows (Day 8 fix 4);
//   finishes        what a finish commits. A routine finish (fetchDevice, before the poll's sprite drop) commits
//                   the started tracks and keeps the pending ones, so a demo tween survives the next routine
//                   finish; a cancel (a page change, link loss, quiet hours, OTA, a sprite drop outside a poll)
//                   commits the pending ones too, snapping them to their targets. A charge always lands (the
//                   caller passes cancel for it).
static inline bool cydTrackNeedsStep(const CydTrack& t) { return t.valid && t.moving; }
static inline bool cydTrackBusy(const CydTrack& t, uint32_t nowMs, bool charging = false) {
  return t.valid && t.moving && (charging || !cydTrackPending(t, nowMs));
}
static inline bool cydTrackFinishes(const CydTrack& t, uint32_t nowMs, bool cancel) {
  return t.valid && t.moving && (cancel || !cydTrackPending(t, nowMs));
}

// ---- Day 8: the up-crossing flash (§4) ------------------------------------------------------------------
// At the end of a tween that crossed wa or ca upward, the lit marks and the L-brackets go text, off, text,
// then the level colour, four 60 ms phases from 450 to 690 ms after the tween's start (motion.ts sampleTrack:
// phase = floor((now - start - 450) / 60)). Timed from the tween's start, not from when the loop committed it,
// so a late commit shortens phase 0 instead of shifting the flash off the phone's frame.
#define CYD_FLASH_NONE 0   // no flash: the marks in their own colours, the brackets `line`
#define CYD_FLASH_TEXT 1   // lit marks (needle included) and brackets in `text`
#define CYD_FLASH_OFF 2    // lit marks drawn unlit (`line`), brackets off (`bg`)
#define CYD_FLASH_LEVEL 3  // the marks in their own colours, the brackets in the level colour
#define CYD_FLASH_END_MS (CYD_TWEEN_MS + CYD_FLASH_MS)  // 690
// The phase at sinceStartMs after the tween's start: -1 before 450 ms, 0-3 during, 4 once it has ended.
static inline int cydFlashPhase(int32_t sinceStartMs) {
  if (sinceStartMs < (int32_t)CYD_TWEEN_MS) return -1;
  const int32_t k = (sinceStartMs - (int32_t)CYD_TWEEN_MS) / (int32_t)CYD_FLASH_PHASE_MS;
  return k > 3 ? 4 : (int)k;
}
// The colour role of a phase (FLASH_PHASES in motion.ts: text, off, text, level).
static inline uint8_t cydFlashRole(int phase) {
  switch (phase) {
    case 0:
    case 2:
      return CYD_FLASH_TEXT;
    case 1:
      return CYD_FLASH_OFF;
    case 3:
      return CYD_FLASH_LEVEL;
    default:
      return CYD_FLASH_NONE;
  }
}
// The role at nowMs of a flash whose tween started at startMs (signed elapsed, so a wrap cannot end it).
static inline uint8_t cydFlashRoleAt(uint32_t nowMs, uint32_t startMs) {
  return cydFlashRole(cydFlashPhase((int32_t)(nowMs - startMs)));
}
// The marks' override: text or off during those phases, else their own colours (the level phase included).
static inline uint8_t cydFlashMarkInk(uint8_t role) {
  return role == CYD_FLASH_TEXT || role == CYD_FLASH_OFF ? role : CYD_FLASH_NONE;
}
// Whether a commit's up-crossing starts a flash on screen (Day 8 fix 18): a normal commit (not snapped: a finish,
// cancel, deadline, slow step or snapped retarget never flashes), the flash not switched off (CYD_SNAP_FLASH),
// a live panel (sprite, awake, no overlay), the feed on the page (its detail page, or the roster), and its marks
// not muted (stale, tracked, link lost).
static inline bool cydFlashEligible(bool snapped, bool flashOff, bool live, bool onPage, bool muted) {
  return !snapped && !flashOff && live && onPage && !muted;
}
// The page's one set of L-brackets during flashes (Day 8 fix 11). roles[i] is feed i's flash role (CYD_FLASH_NONE
// for a feed with no flash, or one off the page) and levels[i] its target's level. Precedence TEXT > OFF > LEVEL >
// NONE, so two flashes with staggered starts never let array order decide; among LEVEL feeds the worst level wins
// (a warn and a crit flash together end in crit). level is -1 unless role is LEVEL.
struct CydBracket {
  uint8_t role;
  int8_t level;
};
static inline CydBracket cydBracketRole(const uint8_t* roles, const uint8_t* levels, int n) {
  CydBracket b = {CYD_FLASH_NONE, -1};
  for (int i = 0; i < n; i++) {
    const uint8_t r = roles[i];
    if (r == CYD_FLASH_TEXT) b.role = CYD_FLASH_TEXT;
    else if (r == CYD_FLASH_OFF && b.role != CYD_FLASH_TEXT) b.role = CYD_FLASH_OFF;
    else if (r == CYD_FLASH_LEVEL && b.role == CYD_FLASH_NONE) b.role = CYD_FLASH_LEVEL;
    if (r == CYD_FLASH_LEVEL && (int)levels[i] > b.level) b.level = (int8_t)levels[i];
  }
  if (b.role != CYD_FLASH_LEVEL) b.level = -1;
  return b;
}

// ---- Day 8: page-entry charge (§4) ----------------------------------------------------------------------
// Page entry pushes the zero frame, then charges over 450 ms. On the roster only the bars charge, row k
// starting 30·k ms after the push, so 8 portrait rows finish at 660 ms. CYD_ROSTER_CHARGE 0, or any sampler
// slower than 33 ms (the §4 frame budget's fallback: "any case over 33 ms"), makes roster entry static.
#define CYD_CHARGE_STAGGER_MS 30u
static inline bool cydRosterChargeOn(int rosterCharge, uint32_t stepMs) { return rosterCharge != 0 && stepMs <= 33u; }
// Whether page entry charges (Day 8 fix 8). Detail entry (and the boot detail self-test) follows the dial's snap
// switch: CYD_SNAP_DIAL makes it static, one full push with no zero frame. Roster entry follows the rule above and
// the roster's snap switch (CYD_SNAP_ROSTER: the same "that effect snaps" outcome).
static inline bool cydEntryChargeOn(bool roster, int rosterCharge, uint32_t stepMs, int snapDial, int snapRoster) {
  if (!roster) return snapDial == 0;
  return snapRoster == 0 && cydRosterChargeOn(rosterCharge, stepMs);
}
// The stagger row of roster feed i (Day 8 fix 6): its visual row. The landscape 5-8 roster has two columns, with
// feed i in row i / 2 (cydLandscapeCellY), so 8 feeds finish at 3·30 + 450 = 540 ms; every other roster is one
// column, row i (portrait 8 rows: 660 ms).
static inline int cydChargeRow(int i, bool landscape, int nFeeds) { return landscape && nFeeds > 4 ? i / 2 : i; }
static inline uint32_t cydChargeRowStart(int row) { return (uint32_t)row * CYD_CHARGE_STAGGER_MS; }
static inline uint32_t cydChargeRowEnd(int row) { return cydChargeRowStart(row) + CYD_TWEEN_MS; }
// Turn track t into a charge: from `from` (0) up to its target, starting at startMs. Its other windows rest at
// their targets (a charge moves the dial window only) and it never flashes: a charge is an entry animation,
// not an up-crossing (§4 is silent; the phone's self-test does not flash either). A moving track commits
// first; returns whether that commit was an up-crossing, so the caller still blinks the LED (Day 7 fix 19).
// *charged is false when there is nothing to charge (no track, or the target equals `from`).
static inline bool cydChargeTrack(CydTrack& t, float from, uint32_t startMs, bool* charged) {
  *charged = false;
  if (!t.valid) return false;
  const bool up = cydCommitTrack(t);
  if (from == t.to) return up;
  cydRestWindows(t);
  t.moving = true;
  t.from = from;
  t.startMs = startMs;
  t.base = cydLevelIndex(from, t.wa, t.ca);
  t.flash = false;
  *charged = true;
  return up;
}
// The roster charge moves every bar of the feed ("only the bars charge"): its other windows rise from 0 on the
// same fraction. Call after cydChargeTrack charged. The detail charge leaves them resting (dial and digits).
static inline void cydChargeWindows(CydTrack& t) {
  for (int k = 0; k < t.nW && k < 3; k++) t.wFrom[k] = 0.0f;
}

// ---- Dirty ranges (buffer rule 4)------------------------------------------------------------------------

static inline int cydLitAt(float shown, int n) { return segLitCountF(shown, n); }
// The needle is the last lit mark; -1 when nothing is lit.
static inline int cydNeedleIndex(int lit) { return lit - 1; }

// The marks to redraw between two samples: every mark whose lit state flipped plus the old and new needle,
// or every lit mark when the level colour changed. [lo, hi); false when nothing changed.
static inline bool cydFlipRange(int litA, int litB, bool levelChanged, int* lo, int* hi) {
  const int mx = litA > litB ? litA : litB;
  const int mn = litA < litB ? litA : litB;
  if (levelChanged) {
    if (mx == 0) return false;
    *lo = 0;
    *hi = mx;
    return true;
  }
  if (litA == litB) return false;
  *lo = mn - 1 < 0 ? 0 : mn - 1;  // the lower needle
  *hi = mx;                       // up to and including the upper needle
  return true;
}

// The digit box is redrawn only when the drawn integer (or its reserved cells) changes; missed integers
// are skipped, never stepped through.
static inline bool cydDigitsChanged(const CydSample& a, const CydSample& b) {
  return a.value != b.value || a.minCells != b.minCells;
}

// ---- Dirty rectangles (buffer rule 4) -------------------------------------------------------------------
struct CydRect {
  int16_t x, y, w, h;  // w or h <= 0: empty
};
static inline bool cydRectEmpty(const CydRect& r) { return r.w <= 0 || r.h <= 0; }
static inline CydRect cydRectUnion(const CydRect& a, const CydRect& b) {
  if (cydRectEmpty(a)) return b;
  if (cydRectEmpty(b)) return a;
  const int x0 = a.x < b.x ? a.x : b.x, y0 = a.y < b.y ? a.y : b.y;
  const int ax1 = a.x + a.w, bx1 = b.x + b.w, ay1 = a.y + a.h, by1 = b.y + b.h;
  const int x1 = ax1 > bx1 ? ax1 : bx1, y1 = ay1 > by1 ? ay1 : by1;
  const CydRect r = {(int16_t)x0, (int16_t)y0, (int16_t)(x1 - x0), (int16_t)(y1 - y0)};
  return r;
}
// Clipped to the panel and clear of the clock patch ([w - 92, w) x [0, 24)): a rect that reaches into the
// patch loses its rows above y 24 (the patch is pushed by paintClock alone, so a dirty rect never paints
// an old second over it).
static inline CydRect cydRectClip(CydRect r, int scrW, int scrH) {
  int x0 = r.x, y0 = r.y, x1 = r.x + r.w, y1 = r.y + r.h;
  if (x0 < 0) x0 = 0;
  if (y0 < 0) y0 = 0;
  if (x1 > scrW) x1 = scrW;
  if (y1 > scrH) y1 = scrH;
  if (x1 > scrW - CYD_CLOCK_PATCH_W && y0 < CYD_HEADER_H) y0 = CYD_HEADER_H;
  const CydRect out = {(int16_t)x0, (int16_t)y0, (int16_t)(x1 - x0), (int16_t)(y1 - y0)};
  return out;
}

// The box around dial segments [lo, hi) of a ring (r, ir) at (cx, cy): each segment's ends and middle at
// both radii, plus 2 px for the anti-aliased edge. Segments span 6 degrees, so three angles per radius find
// every extreme a segment can reach to within a pixel.
static inline CydRect cydDialSegBox(int cx, int cy, int r, int ir, int lo, int hi) {
  float x0 = 1e9f, y0 = 1e9f, x1 = -1e9f, y1 = -1e9f;
  for (int i = lo; i < hi; i++) {
    const float a0 = (float)segDialStartDeg(i);
    const float angles[3] = {a0, a0 + SEG_DIAL_LIT_DEG * 0.5f, a0 + (float)SEG_DIAL_LIT_DEG};
    for (int k = 0; k < 3; k++) {
      const float radii[2] = {(float)r, (float)ir};
      for (int m = 0; m < 2; m++) {
        float x, y;
        cydDialPoint(cx, cy, radii[m], angles[k], &x, &y);
        if (x < x0) x0 = x;
        if (y < y0) y0 = y;
        if (x > x1) x1 = x;
        if (y > y1) y1 = y;
      }
    }
  }
  if (hi <= lo) {
    const CydRect none = {0, 0, 0, 0};
    return none;
  }
  const int ix0 = (int)floorf(x0) - 2, iy0 = (int)floorf(y0) - 2;
  const int ix1 = (int)ceilf(x1) + 3, iy1 = (int)ceilf(y1) + 3;
  const CydRect box = {(int16_t)ix0, (int16_t)iy0, (int16_t)(ix1 - ix0), (int16_t)(iy1 - iy0)};
  return box;
}

// The x span of bar cells [lo, hi) for a bar at x with cells `cell` wide, and the bar's rows plus the tick
// overhangs above and below.
static inline CydRect cydBarCellsBox(int x, int y, int h, int cell, int lo, int hi) {
  if (hi <= lo) {
    const CydRect none = {0, 0, 0, 0};
    return none;
  }
  const int x0 = x + lo * (cell + SEG_BAR_GAP);
  const int x1 = x + hi * (cell + SEG_BAR_GAP) - SEG_BAR_GAP;
  const CydRect box = {(int16_t)x0, (int16_t)(y - SEG_TICK_BAR_OVERHANG), (int16_t)(x1 - x0),
                       (int16_t)(h + 2 * SEG_TICK_BAR_OVERHANG)};
  return box;
}

// ---- Digit and value boxes (dirty rects that must cover what they replace) -------------------------------

// A reading's seven-segment group width at height h (digits plus the suffix cell), or 0 for a height with no
// metrics in segments.h.
static inline int cydDigitGroupW(int h, int value, bool waiting, int minCells) {
  const SegDigitSize* s = segDigitSize(h);
  if (!s) return 0;
  SegDigitLayout lay;
  segDigitLayout(s, value, waiting, minCells, &lay);
  return lay.w;
}

// The detail page's digit box for a reading: middle-centred on the digit datum, at the two- or three-digit
// height. A step clears and pushes the union of the old and new boxes; it has to stay inside the ring's inner
// radius so the clear never touches an arc (host-checked).
static inline CydRect cydDetailDigitBox(const CydDetail& d, int value, bool waiting, int minCells) {
  const int h = cydDigitH(d.h2, d.h3, value, waiting, minCells);
  const int w = cydDigitGroupW(h, value, waiting, minCells);
  const int right = cydCentredRight(d.digitCx, w);
  const CydRect r = {(int16_t)(right - w), (int16_t)(d.digitCy - h / 2), (int16_t)w, (int16_t)h};
  return r;
}

// The values whose FONT2 text can be the widest while a tween runs between lo and hi (either order): both
// ends, the largest value of every digit count in range (9, 99, 999), and 1000 (printed `999+`) when the
// range passes 999. Returns how many it wrote (at most 6). FONT2's digits share one advance, so a text's
// width depends only on its digit count and suffix, and these cover every count and suffix in range. The
// caller measures each one (cydValueSlotW) rather than assuming which is widest: `999%` is wider than `999+`.
static inline int cydWideCandidates(int lo, int hi, int* out) {
  if (lo > hi) {
    const int t = lo;
    lo = hi;
    hi = t;
  }
  if (lo < 0) lo = 0;
  if (hi < 0) hi = 0;
  int n = 0;
  out[n++] = lo;
  if (hi != lo) out[n++] = hi;
  const int nines[3] = {9, 99, 999};
  for (int k = 0; k < 3; k++)
    if (nines[k] > lo && nines[k] < hi) out[n++] = nines[k];
  if (lo <= 999 && hi > 999 && hi != 1000) out[n++] = 1000;
  return n;
}

// The FONT2 value slot's width across a tween from `from` to `to`: the widest formatted candidate, measured by
// width(text). The landscape-dense name slot reserves it, so the name keeps one width while the value counts.
template <typename W>
static inline int cydValueSlotW(int from, int to, W width) {
  int c[6];
  const int n = cydWideCandidates(from, to, c);
  int best = 0;
  for (int k = 0; k < n; k++) {
    char t[8];
    cydPctText(t, sizeof(t), c[k]);
    const int w = width(t);
    if (w > best) best = w;
  }
  return best;
}

// A right-aligned FONT2 value box (16 px tall) that is w px wide.
static inline CydRect cydValueBox(int right, int top, int w) {
  const CydRect r = {(int16_t)(right - w), (int16_t)top, (int16_t)w, 16};
  return r;
}

// ---- §5 PWM -------------------------------------------------------------------------------------------
#define CYD_PWM_BITS 12
#define CYD_PWM_MAX 4095u
#define CYD_PWM_HZ 19531u           // 80 MHz / 4096: the fastest 12-bit LEDC rate
#define CYD_PWM_FALLBACK_HZ 19000u  // if a channel of a shared timer pair refuses 19,531 Hz

// The frequency a shared timer pair should run at, given what the first attempt on each channel returned
// (ledcSetup's real frequency on core 2, 0 on failure; core 3 maps its bool to 0 / CYD_PWM_HZ). Either
// channel failing moves both to the fallback, since the two share one timer.
static inline uint32_t cydPwmPairHz(uint32_t gotA, uint32_t gotB) {
  return (gotA == 0 || gotB == 0) ? CYD_PWM_FALLBACK_HZ : CYD_PWM_HZ;
}

// Backlight: active-high, level8 x 16 + level8 / 16, so 0 -> 0 and 255 -> 4095.
static inline uint16_t cydBacklightDuty12(uint8_t level8) { return (uint16_t)(level8 * 16u + level8 / 16u); }

// ---- §5 RGB: perceived 16-bit level -> gamma -> per-die gain -> active-low pin duty ------------------
// Gamma 2.2 to 12 bits: round(4095 * (i / 255)^2.2), generated (python, see impl-notes Day 7).
static const uint16_t CYD_GAMMA12[256] = {
     0,    0,    0,    0,    0,    1,    1,    2,    2,    3,    3,    4,    5,    6,    7,    8,
     9,   11,   12,   14,   15,   17,   19,   21,   23,   25,   27,   29,   32,   34,   37,   40,
    43,   46,   49,   52,   55,   59,   62,   66,   70,   73,   77,   82,   86,   90,   95,   99,
   104,  109,  114,  119,  124,  129,  135,  140,  146,  152,  158,  164,  170,  176,  182,  189,
   196,  202,  209,  216,  224,  231,  238,  246,  254,  261,  269,  277,  286,  294,  302,  311,
   320,  328,  337,  347,  356,  365,  375,  384,  394,  404,  414,  424,  435,  445,  456,  467,
   477,  488,  500,  511,  522,  534,  545,  557,  569,  581,  594,  606,  619,  631,  644,  657,
   670,  683,  697,  710,  724,  738,  752,  766,  780,  794,  809,  823,  838,  853,  868,  884,
   899,  914,  930,  946,  962,  978,  994, 1011, 1027, 1044, 1061, 1078, 1095, 1112, 1130, 1147,
  1165, 1183, 1201, 1219, 1237, 1256, 1274, 1293, 1312, 1331, 1350, 1370, 1389, 1409, 1429, 1449,
  1469, 1489, 1509, 1530, 1551, 1572, 1593, 1614, 1635, 1657, 1678, 1700, 1722, 1744, 1766, 1789,
  1811, 1834, 1857, 1880, 1903, 1926, 1950, 1974, 1997, 2021, 2045, 2070, 2094, 2119, 2143, 2168,
  2193, 2219, 2244, 2270, 2295, 2321, 2347, 2373, 2400, 2426, 2453, 2479, 2506, 2534, 2561, 2588,
  2616, 2644, 2671, 2700, 2728, 2756, 2785, 2813, 2842, 2871, 2900, 2930, 2959, 2989, 3019, 3049,
  3079, 3109, 3140, 3170, 3201, 3232, 3263, 3295, 3326, 3358, 3390, 3421, 3454, 3486, 3518, 3551,
  3584, 3617, 3650, 3683, 3716, 3750, 3784, 3818, 3852, 3886, 3920, 3955, 3990, 4025, 4060, 4095,
};

// A perceived level (0..65535) to a linear 12-bit duty: entry i sits at level i * 257 (65535 / 255), and a
// level between two entries interpolates linearly between them.
static inline uint16_t cydGamma12(uint16_t level16) {
  const uint32_t pos = (uint32_t)level16 * 255u;  // 0 .. 255 * 65535
  const uint32_t i = pos / 65535u;
  const uint32_t frac = pos % 65535u;
  if (i >= 255u) return CYD_GAMMA12[255];
  const uint32_t a = CYD_GAMMA12[i], b = CYD_GAMMA12[i + 1];
  return (uint16_t)(a + ((b - a) * frac + 32767u) / 65535u);
}

// A per-die gain (1.0 = as is) on a linear duty, rounded and capped at full scale.
static inline uint16_t cydApplyGain(uint16_t duty12, float gain) {
  if (!(gain > 0.0f)) return 0;
  const float v = (float)duty12 * gain + 0.5f;
  return v >= (float)CYD_PWM_MAX ? (uint16_t)CYD_PWM_MAX : (uint16_t)v;
}

// The LEDs are common-anode (active-low): the pin duty is 4095 - duty12.
static inline uint16_t cydLedPinDuty(uint16_t duty12, bool activeLow = true) {
  if (duty12 > CYD_PWM_MAX) duty12 = CYD_PWM_MAX;
  return activeLow ? (uint16_t)(CYD_PWM_MAX - duty12) : duty12;
}

// Perceived percent (0..100) as a 16-bit level.
static inline uint16_t cydPct16(float pct) {
  if (!(pct > 0.0f)) return 0;
  if (pct >= 100.0f) return 65535u;
  return (uint16_t)(pct * 65535.0f / 100.0f + 0.5f);
}

// ---- §5 LED waveforms, phase-locked to the server epoch (esp_timer ms + srvBaseMs) -------------------
#define CYD_LED_OK_PERIOD_MS 6000u
#define CYD_LED_WARN_PERIOD_MS 2400u
#define CYD_CRIT_BEAT_MS 1400u      // CRIT_BEAT_MS in phone-chrome.ts
#define CYD_LINK_BLINK_MS 2000u     // 0.5 Hz
#define CYD_LINK_ON_MS 1000u        // 50% duty (the spec leaves it open)

static inline uint32_t cydPhaseMs(int64_t epochMs, uint32_t period) {
  int64_t m = epochMs % (int64_t)period;
  if (m < 0) m += period;
  return (uint32_t)m;
}

// The phone's sine (sineFrames): lo + (hi - lo)(1 - cos 2*pi*phase) / 2, lowest at phase 0.
static inline uint16_t cydSineLevel(int64_t epochMs, uint32_t period, uint16_t lo, uint16_t hi) {
  const float ph = (float)cydPhaseMs(epochMs, period) / (float)period;
  const float v = (float)lo + ((float)hi - (float)lo) * (1.0f - cosf(6.28318531f * ph)) * 0.5f;
  return (uint16_t)(v + 0.5f);
}

// The crit beat: peaks over [0,120] and [200,320] ms of every 1,400 ms of server time (CRIT_PEAKS). Both
// ends are inclusive: the phone's keyframe at each peak's `end` is still at the peak, and it falls over the
// next 20 ms. The LED switches in one 20 ms tick, with the same phase origin (phase 0 = the first peak's start).
static inline bool cydCritPeak(int64_t epochMs) {
  const uint32_t ph = cydPhaseMs(epochMs, CYD_CRIT_BEAT_MS);
  return ph <= 120u || (ph >= 200u && ph <= 320u);
}

static inline bool cydLinkBlinkOn(int64_t epochMs) { return cydPhaseMs(epochMs, CYD_LINK_BLINK_MS) < CYD_LINK_ON_MS; }

// The up-crossing double blink: on, off, on, then back to the state's own waveform, 60 ms each (§4's four
// phases). blinkMs = ms since the blink began.
#define CYD_BLINK_ON 1
#define CYD_BLINK_OFF 2
#define CYD_BLINK_STATE 0
static inline uint8_t cydBlinkPhase(uint32_t blinkMs) {
  if (blinkMs < CYD_FLASH_PHASE_MS) return CYD_BLINK_ON;
  if (blinkMs < 2u * CYD_FLASH_PHASE_MS) return CYD_BLINK_OFF;
  if (blinkMs < 3u * CYD_FLASH_PHASE_MS) return CYD_BLINK_ON;
  return CYD_BLINK_STATE;
}

// ledTick's blink bookkeeping. The loop bumps a counter once per up-crossing; the tick compares it with the
// last count it saw. Coalescing (§5, Day 7 fix 15): crossings that land before the same tick are one visual
// event, and a crossing that lands while a blink is running is absorbed into it. A running blink is never
// restarted, so the LED shows one clean on/off/on and never a stuttered one. A blink that has run its four
// phases ends before a new count is looked at, so a crossing in the same tick starts a fresh one.
struct CydBlink {
  uint32_t seen;   // the last blinkCount taken in
  uint32_t start;  // when the running blink began
  bool live;
};
// Advance at tick time now with the published count; returns ms into the running blink, or -1 for none.
static inline int32_t cydBlinkStep(CydBlink& b, uint32_t count, uint32_t now) {
  if (b.live && now - b.start >= CYD_FLASH_MS) b.live = false;
  if (count != b.seen) {
    b.seen = count;
    if (!b.live) {
      b.start = now;
      b.live = true;
    }
  }
  return b.live ? (int32_t)(now - b.start) : -1;
}

// ---- LED modes and severity -------------------------------------------------------------------------
#define CYD_LED_OFF 0
#define CYD_LED_OK 1
#define CYD_LED_WARN 2
#define CYD_LED_CRIT 3
#define CYD_LED_LINK_LOST 4
#define CYD_LED_BOOT 5    // lamp test (R, G, B), then dark while joining
#define CYD_LED_PORTAL 6  // steady dim blue (the old portal indication)
#define CYD_LED_OTA 7     // blue, 1 Hz blink: a transfer owns the board

// Severity (§5): the worst level among fresh, metered, non-ghost feeds (cydFeedState NONE), or -1 when no
// feed is eligible. A stale reading never drives the LED.
static inline int cydSeverity(const uint8_t* nWins, const uint8_t* stale, const uint8_t* ghost, const uint8_t* lv,
                              int n) {
  int worst = -1;
  for (int i = 0; i < n; i++) {
    if (cydFeedState(nWins[i], stale[i] != 0, ghost[i] != 0) != CYD_STATE_NONE) continue;
    const int l = lv[i] > 2 ? 2 : lv[i];
    if (l > worst) worst = l;
  }
  return worst;
}

// The usage-frame LED mode: link lost blinks amber; with the link up, the severity (no eligible feed: off).
static inline uint8_t cydLedUsageMode(bool linkUp, int severity) {
  if (!linkUp) return CYD_LED_LINK_LOST;
  if (severity < 0) return CYD_LED_OFF;
  return severity >= 2 ? CYD_LED_CRIT : (severity == 1 ? CYD_LED_WARN : CYD_LED_OK);
}

// Hues at full perceived strength. Amber: the phone's warn is #ffb347, but this LED's green die swamps a
// literal mix (it read green on Day 1-6 hardware); the old hand-tuned amber was red full + green 40/255
// linear, which is ~110/255 perceived under gamma 2.2. Blue is dropped (it only washes amber toward white).
#define CYD_AMBER_R 255
#define CYD_AMBER_G 110
#define CYD_AMBER_B 0

struct CydRgb16 {
  uint16_t r, g, b;  // perceived levels, 0..65535
};

static inline CydRgb16 cydHue(uint8_t r8, uint8_t g8, uint8_t b8, uint16_t level16) {
  CydRgb16 c;
  c.r = (uint16_t)(((uint32_t)level16 * r8 + 127u) / 255u);
  c.g = (uint16_t)(((uint32_t)level16 * g8 + 127u) / 255u);
  c.b = (uint16_t)(((uint32_t)level16 * b8 + 127u) / 255u);
  return c;
}

// The boot lamp test: red, green, blue at 50% for 200 ms each, then dark (the joining screens).
#define CYD_LAMP_STEP_MS 200u
static inline CydRgb16 cydBootLamp(uint32_t modeMs) {
  const uint16_t half = cydPct16(50.0f);
  if (modeMs < CYD_LAMP_STEP_MS) return cydHue(255, 0, 0, half);
  if (modeMs < 2u * CYD_LAMP_STEP_MS) return cydHue(0, 255, 0, half);
  if (modeMs < 3u * CYD_LAMP_STEP_MS) return cydHue(0, 0, 255, half);
  return cydHue(0, 0, 0, 0);
}

struct CydLedIn {
  uint8_t mode;
  uint8_t glowR, glowG, glowB;  // the theme's `glow` role
  bool demo;
  bool quiet;
};

// One LED frame, as perceived levels. epochMs = server time; modeMs = ms since the mode was entered (boot
// lamp test); blinkMs = ms since the last up-crossing blink began, or < 0 for none. Quiet hours win over
// everything, the link blink included.
static inline CydRgb16 cydLedLevels(const CydLedIn& in, int64_t epochMs, uint32_t modeMs, int32_t blinkMs) {
  const CydRgb16 off = {0, 0, 0};
  if (in.quiet) return off;
  uint8_t r8 = 0, g8 = 0, b8 = 0;
  uint16_t level = 0;
  switch (in.mode) {
    case CYD_LED_OK:
      r8 = in.glowR, g8 = in.glowG, b8 = in.glowB;
      level = in.demo ? cydSineLevel(epochMs, CYD_LED_OK_PERIOD_MS, cydPct16(16), cydPct16(45))
                      : cydSineLevel(epochMs, CYD_LED_OK_PERIOD_MS, cydPct16(8), cydPct16(28));
      break;
    case CYD_LED_WARN:
      r8 = CYD_AMBER_R, g8 = CYD_AMBER_G, b8 = CYD_AMBER_B;
      level = cydSineLevel(epochMs, CYD_LED_WARN_PERIOD_MS, cydPct16(15), cydPct16(60));
      break;
    case CYD_LED_CRIT:
      r8 = 255;
      level = cydCritPeak(epochMs) ? 65535u : cydPct16(20);
      break;
    case CYD_LED_LINK_LOST:
      r8 = CYD_AMBER_R, g8 = CYD_AMBER_G, b8 = CYD_AMBER_B;
      level = cydLinkBlinkOn(epochMs) ? cydPct16(15) : 0;
      break;
    case CYD_LED_BOOT:
      return cydBootLamp(modeMs);
    case CYD_LED_PORTAL:
      b8 = 255;
      level = cydPct16(50);
      break;
    case CYD_LED_OTA:
      b8 = 255;
      level = (modeMs % 1000u) < 500u ? cydPct16(50) : 0;
      break;
    default:
      return off;
  }
  // The double blink rides on the usage states only (a crossing lands in warn or crit).
  if (blinkMs >= 0 && (in.mode == CYD_LED_OK || in.mode == CYD_LED_WARN || in.mode == CYD_LED_CRIT)) {
    const uint8_t ph = cydBlinkPhase((uint32_t)blinkMs);
    if (ph == CYD_BLINK_ON) level = 65535u;
    else if (ph == CYD_BLINK_OFF) level = 0;
  }
  return cydHue(r8, g8, b8, level);
}

// A perceived die level to its pin duty: gamma, gain, then the active-low inversion.
static inline uint16_t cydDiePinDuty(uint16_t level16, float gain, bool activeLow = true) {
  return cydLedPinDuty(cydApplyGain(cydGamma12(level16), gain), activeLow);
}

// ---- Auto-rotate hold (Day 6 carry-forward 1): a flag plus a start stamp, never a deadline. Returns
// whether auto-rotate is still held, clearing the flag once holdMs have elapsed. A stamp taken up to
// CYD_HOLD_SKEW_MS later than nowMs (an input handler stamps with a fresher millis() than the caller's)
// reads as "just started"; anything further ahead is not a skew but a flag left unchecked past 2^31 ms, and
// counts as elapsed. main.cpp evaluates this once per loop pass, unconditionally, so a flag never ages
// unseen.
#define CYD_HOLD_SKEW_MS 1000u
static inline bool cydHoldActive(bool& active, uint32_t nowMs, uint32_t startMs, uint32_t holdMs) {
  if (!active) return false;
  const uint32_t elapsed = nowMs - startMs;
  if ((uint32_t)(startMs - nowMs) < CYD_HOLD_SKEW_MS && startMs != nowMs) return true;  // stamped just after nowMs
  if (elapsed >= holdMs) {
    active = false;
    return false;
  }
  return true;
}

// ---- Day 8: the showreel clock (§4 phase and demo clock, buffer rule 7) ---------------------------------
// Server epoch ms throughout (the CYD's is esp_timer ms + its `e` base). The constants are showreel.ts's and
// motion.ts's.
#define CYD_SHOWREEL_STEP_MS 8000
#define CYD_SHOWREEL_EARLY_MS 500       // a poll up to 500 ms early counts as the next step (showreelStep)
#define CYD_SHOWREEL_PERIOD_MS 64000    // 8 steps
#define CYD_DEMO_POLL_OFFSET_MS 150     // polls go out at do + 8000k + 150
#define CYD_DEMO_TWEEN_OFFSET_MS 1000   // tweens start at do + 8000k + 1000
#define CYD_DEMO_MAX_WAIT_MS 1500       // DEMO_MAX_WAIT_MS: the longest a demo tween waits after its payload
#define CYD_PIN_FROM_MS 4000            // rule 7: story t in [4 s, 44 s) pins the climbing feed's detail page
#define CYD_PIN_TO_MS 44000

// Floor division and modulo (C++ truncates toward zero; a story before `do` needs the floor).
static inline int64_t cydFloorDiv(int64_t a, int64_t b) {
  int64_t q = a / b;
  if ((a % b != 0) && ((a < 0) != (b < 0))) q--;
  return q;
}
static inline int64_t cydFloorMod(int64_t a, int64_t b) { return a - cydFloorDiv(a, b) * b; }

// showreelStep(now, origin).global: the step the server answers for, never below 0.
static inline int64_t cydShowreelGlobal(int64_t nowMs, int64_t origin) {
  const int64_t g = cydFloorDiv(nowMs - origin + CYD_SHOWREEL_EARLY_MS, CYD_SHOWREEL_STEP_MS);
  return g < 0 ? 0 : g;
}
// The next demo poll slot, do + 8000k + 150, strictly after both serverNow and the slot last polled (nextPollAt
// in motion.ts: an early wake or a clock-base wobble never polls one step twice). lastSlot 0 = none yet.
static inline int64_t cydDemoNextPoll(int64_t serverNow, int64_t origin, int64_t lastSlot) {
  const int64_t ref = lastSlot > serverNow ? lastSlot : serverNow;
  const int64_t k = cydFloorDiv(ref - origin - CYD_DEMO_POLL_OFFSET_MS, CYD_SHOWREEL_STEP_MS) + 1;
  return origin + CYD_SHOWREEL_STEP_MS * k + CYD_DEMO_POLL_OFFSET_MS;
}
// demoTweenStart: do + 8000·global(e) + 1000, from the payload's `e`.
static inline int64_t cydDemoTweenStart(int64_t e, int64_t origin) {
  return origin + CYD_SHOWREEL_STEP_MS * cydShowreelGlobal(e, origin) + CYD_DEMO_TWEEN_OFFSET_MS;
}
// How long after landing (serverNow) the tween waits for tweenAt: 0 when the fetch landed later (it starts at
// once), capped at CYD_DEMO_MAX_WAIT_MS as the phone caps it (min(t1 + 1500, tweenAt - skew)).
static inline uint32_t cydDemoStartDelay(int64_t tweenAt, int64_t serverNow) {
  const int64_t d = tweenAt - serverNow;
  if (d <= 0) return 0;
  return d > CYD_DEMO_MAX_WAIT_MS ? (uint32_t)CYD_DEMO_MAX_WAIT_MS : (uint32_t)d;
}
// Local ms until a server-time slot (the poll timer): 0 if it has passed, capped at two steps so a bad base
// can never park the poll.
static inline uint32_t cydDemoWaitMs(int64_t slot, int64_t serverNow) {
  const int64_t d = slot - serverNow;
  if (d <= 0) return 0;
  return d > 2 * CYD_SHOWREEL_STEP_MS ? (uint32_t)(2 * CYD_SHOWREEL_STEP_MS) : (uint32_t)d;
}
// Story time t = (now - do) mod 64 s, and which 64 s pass it is in. Before `do` the story has not started:
// t is -1 (no pin).
static inline int64_t cydStoryMs(int64_t serverNow, int64_t origin) {
  if (serverNow < origin) return -1;
  return cydFloorMod(serverNow - origin, CYD_SHOWREEL_PERIOD_MS);
}
static inline int64_t cydStoryPass(int64_t serverNow, int64_t origin) {
  return cydFloorDiv(serverNow - origin, CYD_SHOWREEL_PERIOD_MS);
}
// Rule 7's window: story t in [4 s, 44 s).
static inline bool cydPinWindow(int64_t storyMs) { return storyMs >= CYD_PIN_FROM_MS && storyMs < CYD_PIN_TO_MS; }

// The pin override (Day 8 fix 1): passes lo..hi of the showreel that started at `origin` are parked. It is keyed to
// the (origin, pass) pair, so a new take (a new `do`) or the showreel ending never inherits an old override.
// origin 0 = nothing parked.
struct CydPinPark {
  int64_t origin;
  int64_t lo, hi;
};
static inline CydPinPark cydPinParkNone() {
  const CydPinPark k = {0, 0, -1};
  return k;
}
static inline bool cydPinParked(const CydPinPark& k, int64_t origin, int64_t pass) {
  return origin > 0 && k.origin == origin && pass >= k.lo && pass <= k.hi;
}
// Add passes lo..hi of origin to k. A different origin replaces k; ranges that touch or overlap merge; otherwise
// the new range replaces the old (only the current pass and later ones can still pin).
static inline CydPinPark cydPinParkAdd(CydPinPark k, int64_t origin, int64_t lo, int64_t hi) {
  if (origin <= 0 || hi < lo) return k;
  if (k.origin == origin && k.hi >= k.lo && k.hi + 1 >= lo && k.lo <= hi + 1) {
    if (lo < k.lo) k.lo = lo;
    if (hi > k.hi) k.hi = hi;
    return k;
  }
  const CydPinPark n = {origin, lo, hi};
  return n;
}
// A tap or BOOT press at serverNow starts a manual hold over [serverNow, serverNow + holdMs). The park rule: a
// pass is parked when that hold overlaps its pin window [4 s, 44 s), that is when the press lands inside the
// window, or when the hold is still running as the window opens (t crosses 4 s while held). Otherwise a hold
// from t = 50 s, or from t = 1 s, would end mid-window and the pin would snap in after the flash. A press
// whose hold ends before 4 s parks nothing; passes before `do` (story -1) never pin.
static inline CydPinPark cydPinParkTap(CydPinPark k, int64_t serverNow, int64_t origin, uint32_t holdMs) {
  if (origin <= 0) return k;
  const int64_t end = serverNow + (int64_t)holdMs;
  // Window p is [origin + 64000p + 4000, origin + 64000p + 44000): it overlaps [serverNow, end) when it ends
  // after serverNow and starts before end.
  int64_t lo = cydFloorDiv(serverNow - origin - CYD_PIN_TO_MS, CYD_SHOWREEL_PERIOD_MS) + 1;
  const int64_t hi = cydFloorDiv(end - origin - CYD_PIN_FROM_MS - 1, CYD_SHOWREEL_PERIOD_MS);
  if (lo < 0) lo = 0;
  return cydPinParkAdd(k, origin, lo, hi);
}
// The same rule, sampled by the loop: a hold that is running while story t is inside the window parks that pass
// (it covers a hold that began before the showreel's clock was usable).
static inline CydPinPark cydPinParkHeld(CydPinPark k, int64_t serverNow, int64_t origin, bool held) {
  if (!held || origin <= 0) return k;
  const int64_t t = cydStoryMs(serverNow, origin);
  if (t < 0 || !cydPinWindow(t)) return k;
  const int64_t p = cydStoryPass(serverNow, origin);
  return cydPinParkAdd(k, origin, p, p);
}
// Whether the pin holds: in its window, this (origin, pass) not parked, and no manual hold runs.
static inline bool cydPinActive(int64_t serverNow, int64_t origin, const CydPinPark& park, bool held) {
  if (origin <= 0 || held) return false;
  const int64_t t = cydStoryMs(serverNow, origin);
  return t >= 0 && cydPinWindow(t) && !cydPinParked(park, origin, cydStoryPass(serverNow, origin));
}

// Whether a payload moved the logical page (Day 8 fix 9): roster to detail or back, or a detail page onto a
// different feed (feed identity, so a reorder that keeps the feed keeps its page). page is -2 cold start, -1 the
// roster, else a detail page whose feed id is id. Leaving cold start is first data, not a page entry (the boot
// self-test covers boot), and entering cold start draws no page.
static inline bool cydPageMoved(int oldPage, const char* oldId, int newPage, const char* newId) {
  if (oldPage == -2 || newPage == -2) return false;
  if ((oldPage < 0) != (newPage < 0)) return true;
  if (oldPage < 0) return false;
  return strcmp(oldId ? oldId : "", newId ? newId : "") != 0;
}

// ---- Day 8: firmware results (Fable carry-forward 5) ---------------------------------------------------
// Whether an ArduinoOTA error writes its `err:ota-<reason>` into fwResult. Only a transfer that took the panel
// (onStart ran) is a result: a refused attempt (a wrong password, a refused begin) writes nothing. It never
// replaces an undelivered result from the web updater or the boot check (`ok`, `rolled-back`, a web `err:`);
// an older ArduinoOTA result is replaced.
static inline bool cydOtaErrorWritesResult(bool took, const char* pending) {
  if (!took) return false;
  if (!pending || !pending[0]) return true;
  return strncmp(pending, "err:ota-", 8) == 0;
}
