// Test-only copy of TFT_eSPI's character width tables for FONT2 (Fonts/Font16.c, widtbl_f16) and FONT4
// (Fonts/Font32rle.c, widtbl_f32), from TFT_eSPI by Bodmer (BSD/FreeBSD licences; see its license.txt). The measure
// mirrors TFT_eSPI::textWidth for fonts 2-8: the sum of the table widths, with any byte outside 32-127
// counted as a space. If the font or a label changes, the §3 "fits" checks in cyd_layout_test.cpp fail
// instead of the panel quietly showing `TRACK.`.
#pragma once

static const unsigned char kWidthFont2[96] = {
    6, 3, 4, 9, 8, 9, 9, 3,  7, 7, 8, 6, 3, 6, 5, 7,  8, 8, 8, 8, 8, 8, 8, 8,  8, 8, 3, 3, 6, 6, 6, 8,
    9, 8, 8, 8, 8, 8, 8, 8,  8, 4, 8, 8, 7, 10, 8, 8, 8, 8, 8, 8, 8, 8, 8, 10, 8, 8, 8, 4, 7, 4, 7, 9,
    // 0x60 is 5 (degree): Font16.c defines TFT_ESPI_GRAVE_IS_DEGREE itself (line 8), selecting that row.
    5, 7, 7, 7, 7, 7, 6, 7,  7, 4, 5, 6, 4, 8, 7, 8,  7, 8, 6, 6, 5, 7, 8, 8,  6, 7, 7, 5, 3, 5, 8, 6,
};

static const unsigned char kWidthFont4[96] = {
    5,  8,  8,  19, 14, 21, 17, 6,  8,  8,  12, 10, 7,  8,  7,  8,  14, 14, 14, 14, 14, 14, 14, 14,
    14, 14, 7,  7,  14, 9,  14, 13, 25, 16, 17, 18, 18, 16, 15, 19, 18, 6,  13, 17, 13, 21, 18, 19,
    16, 19, 17, 16, 14, 18, 15, 23, 15, 16, 16, 9,  13, 9,  12, 13, 9,  14, 15, 13, 15, 14, 8,  15,
    15, 6,  6,  12, 6,  22, 15, 15, 15, 15, 8,  12, 7,  14, 12, 18, 13, 13, 12, 13, 13, 13, 15, 1,
};

struct TftFontWidth {
  const unsigned char* table;
  int operator()(const char* s) const {
    int w = 0;
    for (const unsigned char* p = (const unsigned char*)s; *p; p++) {
      w += table[(*p > 31 && *p < 128) ? *p - 32 : 0];
    }
    return w;
  }
};
static const TftFontWidth kFont2 = {kWidthFont2};
static const TftFontWidth kFont4 = {kWidthFont4};
