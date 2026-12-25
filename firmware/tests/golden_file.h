// Compares a table printed by a host test with firmware/tests/golden/<name>, which the web preview's tests print
// too. Run from the repository root. `--write` as the test's argument rewrites the file instead.
#pragma once
#include <stdarg.h>
#include <stdio.h>
#include <string.h>
#include <string>

struct GoldenTable {
  std::string text;
  void line(const char* fmt, ...) __attribute__((format(printf, 2, 3))) {
    char buf[256];
    va_list ap;
    va_start(ap, fmt);
    vsnprintf(buf, sizeof(buf), fmt, ap);
    va_end(ap);
    text += buf;
    text += '\n';
  }
  bool check(const char* name, bool write) const {
    const std::string path = std::string("firmware/tests/golden/") + name;
    if (write) {
      FILE* f = fopen(path.c_str(), "wb");
      if (!f) return false;
      fwrite(text.data(), 1, text.size(), f);
      fclose(f);
      return true;
    }
    std::string have;
    FILE* f = fopen(path.c_str(), "rb");
    if (!f) {
      fprintf(stderr, "%s: cannot read (run from the repository root)\n", path.c_str());
      return false;
    }
    char buf[4096];
    for (size_t n; (n = fread(buf, 1, sizeof(buf), f)) > 0;) have.append(buf, n);
    fclose(f);
    std::string clean;
    for (char c : have)
      if (c != '\r') clean += c;
    if (clean == text) return true;
    fprintf(stderr, "%s differs from this build's table:\n%s", path.c_str(), text.c_str());
    return false;
  }
};
