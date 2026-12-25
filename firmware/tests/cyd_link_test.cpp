// Host test for cyd_link.h: the words for a lost link, the retry pace, the Wi-Fi watch and the frame hash.
#include "cyd_link.h"
#include "golden_file.h"
#include "tft_font_widths.h"
#include <assert.h>

static void causes() {
  assert(cydLinkCause(false, 200) == CYD_LINK_WIFI);
  assert(cydLinkCause(true, -1) == CYD_LINK_SERVER && cydLinkCause(true, -11) == CYD_LINK_SERVER);
  assert(cydLinkCause(true, 0) == CYD_LINK_SERVER);
  assert(cydLinkCause(true, 401) == CYD_LINK_TOKEN && cydLinkCause(true, 403) == CYD_LINK_TOKEN);
  assert(cydLinkCause(true, 404) == CYD_LINK_PATH && cydLinkCause(true, 502) == CYD_LINK_HTTP);
  assert(cydLinkCause(true, CYD_HTTP_TOO_BIG) == CYD_LINK_DATA && cydLinkCause(true, CYD_HTTP_BAD_JSON) == CYD_LINK_DATA);
  assert(cydLinkCause(true, CYD_HTTP_STALLED) == CYD_LINK_DATA);
}

static void footer() {
  char left[24];
  // Every cause and the longest LINK LOST time share the portrait footer with at least 8 px between them (STARTING
  // is before the first payload, when the footer is empty).
  for (uint8_t c = CYD_LINK_WIFI; c <= CYD_LINK_DATA; c++) {
    cydFooterLeft(left, sizeof(left), true, c, true, true);
    assert(kFont2(left) + 8 + kFont2("LINK LOST 12:00 PM") <= 240 - 2 * CYD_EDGE);
  }
  cydFooterLeft(left, sizeof(left), false, 0, true, true);
  assert(!strcmp(left, "DEMO"));
  cydFooterLeft(left, sizeof(left), false, 0, false, true);
  assert(!strcmp(left, "AUTO"));
  assert(CYD_EDGE + kFont2("DEMO") < cydPipX(240, 9, 0) && CYD_EDGE + kFont2("AUTO") < cydPipX(240, 9, 0));
  cydFooterLeft(left, sizeof(left), false, 0, false, false);
  assert(!left[0]);
}

static void wrap() {
  char out[4][CYD_WRAP_N];
  const auto chars = [](const char* s) { return (int)strlen(s); };  // one unit a character
  assert(cydWrap("one two three", 7, 4, chars, out) == 2 && !strcmp(out[0], "one two") && !strcmp(out[1], "three"));
  assert(cydWrap("one two three", 7, 1, chars, out) == 1 && !strcmp(out[0], "one tw."));
  assert(cydWrap("abcdefghij kl", 5, 4, chars, out) == 2 && !strcmp(out[0], "abcd.") && !strcmp(out[1], "kl"));
  assert(cydWrap("", 7, 4, chars, out) == 0 && cydWrap("   ", 7, 4, chars, out) == 0);
  assert(cydWrap("a  b", 1, 4, chars, out) == 2 && !strcmp(out[1], "b"));
  // A host name longer than a line and longer than the line buffer still ends, cut.
  assert(cydWrap("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa b", 10, 4, chars, out) == 2);
  assert(!strcmp(out[0], "aaaaaaaaa.") && !strcmp(out[1], "b"));
}

static void feedHelp() {
  char s[32];
  cydStateHelp(s, sizeof(s), CYD_STATE_STALE, "45M", 224, kFont2);
  assert(!strcmp(s, "STALE 45M, see /config"));
  cydStateHelp(s, sizeof(s), CYD_STATE_STALE, "45M", 100, kFont2);
  assert(!strcmp(s, "STALE 45M"));
  cydStateHelp(s, sizeof(s), CYD_STATE_STALE, "", 224, kFont2);
  assert(!strcmp(s, "STALE, see /config"));
  cydStateHelp(s, sizeof(s), CYD_STATE_WAITING, "", 152, kFont2);
  assert(!strcmp(s, "WAITING, see /config"));
  cydStateHelp(s, sizeof(s), CYD_STATE_WAITING, "", 20, kFont2);
  assert(!strcmp(s, "WAITING"));
  cydStateHelp(s, sizeof(s), CYD_STATE_TRACKED, "45M", 224, kFont2);
  assert(!strcmp(s, "TRACKED"));
}

static void retries() {
  assert(cydPollEvery(true, 99, 8000) == 8000 && cydPollEvery(false, 3, 8000) == 8000);
  assert(cydPollEvery(false, 4, 8000) == 15000 && cydPollEvery(false, 10, 8000) == 15000);
  assert(cydPollEvery(false, 11, 8000) == 30000 && cydPollEvery(false, 11, 60000) == 60000);

  // Wi-Fi down: 10 s for the driver, then a join every 30 s, across the millis() wrap.
  CydWifiWatch w = {};
  uint32_t t = 0xFFFFE000u;
  assert(!cydWifiKick(w, false, false, t) && !cydWifiKick(w, false, false, t + 9999));
  assert(cydWifiKick(w, false, false, t + 10000) && !cydWifiKick(w, false, false, t + 10001));
  assert(!cydWifiKick(w, false, false, t + 39999) && cydWifiKick(w, false, false, t + 40000));
  // Back up: the next outage starts over with the driver's 10 s.
  t += 50000;
  assert(!cydWifiKick(w, true, true, t) && !cydWifiKick(w, false, true, t + 1) && !cydWifiKick(w, false, true, t + 10000));
  assert(cydWifiKick(w, false, true, t + 10001));
  // On Wi-Fi with no answer: once per 5 minutes; any answer clears it.
  t += 20000;
  assert(!cydWifiKick(w, true, false, t) && !cydWifiKick(w, true, false, t + 299999));
  assert(cydWifiKick(w, true, false, t + 300000) && !cydWifiKick(w, true, false, t + 300001));
  assert(!cydWifiKick(w, true, true, t + 400000) && !cydWifiKick(w, true, false, t + 700000));
}

static void hash() {
  CydFrameHash a, b;
  a.write((const uint8_t*)"{\"a\":1}", 7);
  for (const char* p = "{\"a\":1}"; *p; p++) b.write((uint8_t)*p);
  assert(a.value() == b.value() && a.n == 7 && a.value() != 0);
  CydFrameHash c;
  c.write((const uint8_t*)"{\"a\":2}", 7);
  assert(c.value() != a.value());
  CydFrameHash fnv;
  fnv.write('a');
  assert(fnv.value() == 0xaf63dc4c8601ec8cULL);  // the published FNV-1a 64 vector
}

int main(int argc, char** argv) {
  causes();
  footer();
  wrap();
  feedHelp();
  retries();
  hash();
  GoldenTable t;
  t.line("# The explanation of a lost link. Printed by cyd_link_test.cpp and tests/cyd-screen.test.ts; each checks this file.");
  static const int kHttp[7] = {0, 0, -1, 401, 404, 502, CYD_HTTP_BAD_JSON};
  static const char* const kWhere[2] = {"192.168.1.50:43127", "usage-monitor.a-long-tailnet-name.ts.net:443"};
  for (int land = 0; land < 2; land++)
    for (int host = 0; host < 2; host++)
      for (uint8_t c = 0; c <= CYD_LINK_DATA; c++) {
        char text[192], left[24], lines[8][CYD_WRAP_N];
        cydLinkHelp(text, sizeof(text), c, "Treehouse Guest", kWhere[host], kHttp[c]);
        cydFooterLeft(left, sizeof(left), true, c, false, false);
        const CydHelpBox box = cydHelpBox(land != 0);
        const int n = cydWrap(text, box.w, box.lines, kFont2, lines);
        t.line("%s %s | %s | %s", land ? "land" : "port", cydLinkTitle(c), cydLinkWord(c), left);
        for (int i = 0; i < n; i++) {
          assert(kFont2(lines[i]) <= box.w);
          t.line("  %s", lines[i]);
        }
        assert(box.y + (n + 1) * CYD_HELP_LINE_H + 1 <= cydContentBottom(land ? 240 : 320));
      }
  assert(kFont2(CYD_HELP_TAP) <= cydHelpBox(true).w);
  const bool ok = t.check("link.txt", argc > 1 && !strcmp(argv[1], "--write"));
  puts(ok ? "link: ok" : "link: FAILED");
  return ok ? 0 : 1;
}
