// Included once by main.cpp after display and network helpers are defined.
// ---- Web updater ------------------------------------------------------------
// /config stages a server-checked .bin and "arms" it with the board's OTA
// password, which the server turns into an HMAC tag and forgets. The poll
// payload then carries `fw`; this board only installs it if the tag matches
// its own OTA password, the download's SHA-256 matches, and the image passes
// the ESP-IDF checks. The new build must reach the server within
// FW_VERIFY_MS or the bootloader rolls back to the previous one.

void toHex(const uint8_t *in, size_t n, char *out) {
  static const char digits[] = "0123456789abcdef";
  for (size_t i = 0; i < n; i++) {
    out[i * 2] = digits[in[i] >> 4];
    out[i * 2 + 1] = digits[in[i] & 15];
  }
  out[n * 2] = 0;
}

bool isHex64(const char *s) {
  if (!s || strlen(s) != 64) return false;
  for (int i = 0; i < 64; i++) {
    if (!isdigit((unsigned char)s[i]) && !(s[i] >= 'a' && s[i] <= 'f')) return false;
  }
  return true;
}

// Boot: work out what we are running and how the last web update ended.
void fwBootCheck() {
  const esp_partition_t *running = esp_ota_get_running_partition();
  esp_ota_img_states_t state;
  if (running && esp_ota_get_state_partition(running, &state) == ESP_OK &&
      state == ESP_OTA_IMG_PENDING_VERIFY) {
    fwPendingVerify = true;
  }
  uint8_t sha[32];
  if (running && esp_partition_get_sha256(running, sha) == ESP_OK) toHex(sha, 32, fwDigest);

  prefs.begin("quotacfg", false);
  if (prefs.isKey("fwbad")) strlcpy(fwBadSha, prefs.getString("fwbad", "").c_str(), sizeof(fwBadSha));
  if (prefs.isKey("fwpend")) {
    String pend = prefs.getString("fwpend", "");
    if (pend == fwDigest) {
      // Booted into the new build. "ok" waits for the first good poll if the
      // bootloader is still watching it (fwConfirmGood); otherwise it is final.
      if (!fwPendingVerify) {
        strlcpy(fwResult, "ok", sizeof(fwResult));
        prefs.remove("fwpend");
        prefs.remove("fwsha");
      }
    } else {
      // We are back on the old build: the new one never confirmed itself.
      String bad = prefs.getString("fwsha", "");
      strlcpy(fwBadSha, bad.c_str(), sizeof(fwBadSha));
      if (bad.length()) prefs.putString("fwbad", bad);
      strlcpy(fwResult, "rolled-back", sizeof(fwResult));
      prefs.remove("fwpend");
      prefs.remove("fwsha");
    }
  }
  prefs.end();
  Serial.printf("fw %s digest=%.12s%s\n", FW_VERSION, fwDigest, fwPendingVerify ? " (pending verify)" : "");
}

void fwConfirmGood() {
  if (!fwPendingVerify) return;
  const esp_err_t result = esp_ota_mark_app_valid_cancel_rollback();
  if (result != ESP_OK) {
    Serial.printf("fw: confirmation failed (%d), still pending\n", (int)result);
    return;
  }
  fwPendingVerify = false;
  prefs.begin("quotacfg", false);
  if (prefs.isKey("fwpend") && prefs.getString("fwpend", "") == fwDigest) {
    strlcpy(fwResult, "ok", sizeof(fwResult));
    prefs.remove("fwpend");
    prefs.remove("fwsha");
    prefs.remove("fwbad");
  }
  prefs.end();
  Serial.println("fw: new build confirmed, rollback cancelled");
}

// A build that cannot reach the server is rolled back, unless someone is in
// the middle of the setup portal fixing the Wi-Fi.
void fwRollbackDeadline() {
  if (!fwPendingVerify || millis() < FW_VERIFY_MS) return;
  if (portalMode && WiFi.softAPgetStationNum() > 0) return;
  Serial.println("fw: no good poll since the update; rolling back");
  esp_ota_mark_app_invalid_rollback_and_reboot();
  fwPendingVerify = false;  // only reached if there is nothing to roll back to
}

void fwParseOffer(JsonDocument &doc) {
  fwOffer.pending = false;
  JsonObject fw = doc["fw"].as<JsonObject>();
  if (fw.isNull()) return;
  const char *s = fw["s"] | "";
  const char *d = fw["d"] | "";
  const char *t = fw["t"] | "";
  const char *v = fw["v"] | "";
  uint32_t n = fw["n"] | 0;
  if (!isHex64(s) || !isHex64(d) || !isHex64(t) || n == 0) return;
  if (!strcmp(d, fwDigest)) return;  // already running it
  if (!strcmp(s, fwBadSha)) return;  // it booted once and rolled back
  if (!strcmp(s, fwFailedSha) && millis() - fwFailedAt < FW_RETRY_MS) return;
  strlcpy(fwOffer.sha, s, sizeof(fwOffer.sha));
  strlcpy(fwOffer.digest, d, sizeof(fwOffer.digest));
  strlcpy(fwOffer.tag, t, sizeof(fwOffer.tag));
  strlcpy(fwOffer.ver, v, sizeof(fwOffer.ver));
  fwOffer.size = n;
  fwOffer.pending = true;
}

bool fwTagOk() {
  char msg[160];
  snprintf(msg, sizeof(msg), "usage-monitor-fw|%s|%lu", fwOffer.sha, (unsigned long)fwOffer.size);
  uint8_t mac[32];
  if (mbedtls_md_hmac(mbedtls_md_info_from_type(MBEDTLS_MD_SHA256), (const uint8_t *)cfgOtaPass,
                      strlen(cfgOtaPass), (const uint8_t *)msg, strlen(msg), mac) != 0) {
    return false;
  }
  char hex[65];
  toHex(mac, 32, hex);
  uint8_t diff = 0;  // constant time
  for (int i = 0; i < 64; i++) diff |= (uint8_t)(hex[i] ^ fwOffer.tag[i]);
  return diff == 0;
}

void fwDrawStart() {
  tft.fillScreen(COL_BG);
  drawHeader(tft, "--:--:--");
  tft.setTextDatum(MC_DATUM);
  tft.setTextColor(COL_GREEN, COL_BG);
  tft.drawString("UPDATING", scrW / 2, scrH / 2 - 52, 4);
  tft.setTextColor(COL_DIM, COL_BG);
  char line[48];
  snprintf(line, sizeof(line), "firmware v%s", fwOffer.ver[0] ? fwOffer.ver : "?");
  tft.drawString(line, scrW / 2, scrH / 2 - 22, 2);
  tft.drawRect(scrW / 2 - 100, scrH / 2, 200, 14, COL_LINE);
  tft.drawString("keep the board powered", scrW / 2, scrH / 2 + 35, 2);
}

void fwDrawProgress(uint32_t got, uint32_t total) {
  int fill = total ? (int)((uint64_t)got * 196 / total) : 0;
  tft.fillRect(scrW / 2 - 98, scrH / 2 + 2, fill, 10, COL_GREEN);
}

// Download, hash and flash. Returns an "err:..." code, or restarts on success.
const char *fwDownload(NetworkClient &client, bool tls) {
  static char err[24];
  // The image sits next to the device endpoint: /api/device -> /api/firmware/image.
  String path = cfgPath;
  int slash = path.lastIndexOf('/');
  path = (slash >= 0 ? path.substring(0, slash) : String("")) + "/firmware/image";

  HTTPClient http;
  http.setConnectTimeout(5000);
  http.setTimeout(15000);
  if (!http.begin(client, cfgHost, cfgPort, path, tls)) return "err:http 0";
  if (cfgToken[0]) http.addHeader("X-Quota-Token", cfgToken);
  int code = http.GET();
  if (code != 200) {
    http.end();
    snprintf(err, sizeof(err), "err:http %d", code);
    return err;
  }
  if (http.getSize() != (int)fwOffer.size) {
    http.end();
    return "err:size";
  }
  if (!Update.begin(fwOffer.size, U_FLASH)) {
    http.end();
    return "err:begin";
  }
  fwDrawStart();

  mbedtls_md_context_t md;
  mbedtls_md_init(&md);
  mbedtls_md_setup(&md, mbedtls_md_info_from_type(MBEDTLS_MD_SHA256), 0);
  mbedtls_md_starts(&md);

  NetworkClient &stream = http.getStream();
  static uint8_t buf[2048];
  uint32_t got = 0;
  uint32_t lastData = millis();
  int lastFill = -1;
  const char *fail = nullptr;
  while (got < fwOffer.size) {
    esp_task_wdt_reset();  // each stall below is bounded by lastData
    size_t avail = stream.available();
    if (!avail) {
      if (!stream.connected() || millis() - lastData > 15000) break;
      delay(2);
      continue;
    }
    size_t want = min(min(avail, sizeof(buf)), (size_t)(fwOffer.size - got));
    int n = stream.read(buf, want);
    if (n <= 0) continue;
    mbedtls_md_update(&md, buf, n);
    if (Update.write(buf, n) != (size_t)n) {
      fail = "err:write";
      break;
    }
    got += n;
    lastData = millis();
    int fill = (int)((uint64_t)got * 100 / fwOffer.size);
    if (fill != lastFill) {
      lastFill = fill;
      fwDrawProgress(got, fwOffer.size);
    }
  }
  http.end();
  uint8_t sha[32];
  mbedtls_md_finish(&md, sha);
  mbedtls_md_free(&md);
  char hex[65];
  toHex(sha, 32, hex);

  if (!fail && got < fwOffer.size) fail = "err:short";
  if (!fail && strcmp(hex, fwOffer.sha)) fail = "err:sha";
  if (fail) {
    Update.abort();
    return fail;
  }
  // end(true) has ESP-IDF verify the whole image before it becomes bootable.
  if (!Update.end(true)) return "err:verify";

  prefs.begin("quotacfg", false);
  prefs.putString("fwpend", fwOffer.digest);
  prefs.putString("fwsha", fwOffer.sha);
  prefs.end();
  tft.setTextDatum(MC_DATUM);
  tft.setTextColor(COL_DIM, COL_BG);
  tft.fillRect(0, scrH / 2 + 25, scrW, 20, COL_BG);
  tft.drawString("installed - restarting", scrW / 2, scrH / 2 + 35, 2);
  Serial.printf("web update: installed v%s, restarting\n", fwOffer.ver);
  delay(600);
  ESP.restart();
  return nullptr;
}

void runWebUpdate() {
  fwOffer.pending = false;
  const char *fail = nullptr;
  bool took = false;  // the transfer started (the panel was handed over): a failure is shown on it
  const esp_partition_t *next = esp_ota_get_next_update_partition(nullptr);
  if (!cfgOtaPass[0]) {
    fail = "err:no-ota-password";
  } else if (!fwTagOk()) {
    fail = "err:auth";
  } else if (!next || fwOffer.size > next->size) {
    fail = "err:too-big";
  } else {
    Serial.printf("web update: v%s, %lu bytes\n", fwOffer.ver, (unsigned long)fwOffer.size);
    animCancel(true);  // rule 2: everything lands, pending tweens too, before the update screen
    otaActive = true;  // keeps ArduinoOTA and repaints out of the way
    ledSetMode(CYD_LED_OTA, quietHours);  // quiet hours keep the LED dark (fix 4)
    panelDirty();      // the update screen draws straight over the panel; the band stays (TLS fits beside it)
    took = true;
    if (cfgTls) {
      NetworkClientSecure client;
      client.setHandshakeTimeout(15);  // well inside LOOP_WDT_S
#ifdef QUOTA_TLS_CA
      client.setCACert(QUOTA_TLS_CA);
#else
      client.setInsecure();
#endif
      fail = fwDownload(client, true);
    } else {
      NetworkClient client;
      fail = fwDownload(client, false);
    }
    otaActive = false;
  }
  if (!fail) return;
  strlcpy(fwResult, fail, sizeof(fwResult));
  strlcpy(fwFailedSha, fwOffer.sha, sizeof(fwFailedSha));
  fwFailedAt = millis();
  Serial.printf("web update refused/failed: %s\n", fail);
  applyStatusLed();
  lastFrameSig = 0;  // full repaint on the next poll
  if (took) {
    // fix 16: the line shows for ~3 s without blocking; the loop then repaints the page (carry-forward 5).
    showOtaFailed(strncmp(fail, "err:", 4) == 0 ? fail + 4 : fail);
    return;
  }
  repaint();
}
