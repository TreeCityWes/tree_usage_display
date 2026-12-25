import { describe, expect, it } from "vitest";
import { describeChange, readBackupFile } from "@/lib/backup-words";
import { BACKUP_KIND, createBackup, restoreBackup } from "@/lib/backup";
import { boardView, resultText, updateStep, type FirmwareStatus } from "@/lib/boards";
import { forward, fromHhMm, minutesOfDay, programmePosition, spanWords, timeLabel, toHhMm, within } from "@/lib/day-clock";
import { FACE_LIST } from "@/lib/faces";
import { convertProgramme, dayAndNight, freeStart, paletteName, rotationPlans, schedulePlans, type Slot } from "@/lib/look-plans";
import { activeLook, parseProgramme } from "@/lib/programme";
import { isQuietHour } from "@/lib/quotas";
import { boardTarget, isLoopback, phoneOrigins, reachableAddresses, toOrigin } from "@/lib/reach";
import { createDefaultStore } from "@/lib/seed";
import { searchSettings, type SearchEntry } from "@/lib/settings-search";
import { screenTheme } from "@/lib/theme";
import type { Programme } from "@/lib/types";
import { uiTheme } from "@/lib/ui-theme";

const HOUR = 3_600_000;

describe("times of day", () => {
  it("reads the server's clock, not the browser's", () => {
    const at = Date.UTC(2026, 11, 24, 3, 5);
    expect(toHhMm(minutesOfDay(at, -300))).toBe("22:05");
    expect(toHhMm(minutesOfDay(at, 330))).toBe("08:35");
  });

  it("writes times and spans for people", () => {
    expect([timeLabel(0), timeLabel(1410), timeLabel(1440)]).toEqual(["00:00", "23:30", "00:00"]);
    expect([timeLabel(0, true), timeLabel(720, true), timeLabel(1410, true)]).toEqual(["12 AM", "12 PM", "11:30 PM"]);
    expect([spanWords(1), spanWords(45), spanWords(60), spanWords(480), spanWords(450)]).toEqual(["1 minute", "45 minutes", "1 hour", "8 hours", "7 h 30 min"]);
    expect(fromHhMm("24:00")).toBeNull();
  });

  it("agrees with the server about quiet hours, across midnight too", () => {
    for (const [start, end] of [["23:00", "07:00"], ["09:00", "17:30"], ["12:00", "12:00"]]) {
      for (let min = 0; min < 1440; min += 15) {
        const at = new Date(2026, 5, 10, Math.floor(min / 60), min % 60).getTime();
        expect(within(min, fromHhMm(start)!, fromHhMm(end)!)).toBe(isQuietHour({ start, end }, at));
      }
    }
    expect(forward(23 * 60, 7 * 60)).toBe(480);
  });
});

describe("look schedule", () => {
  const offset = (at: number) => -new Date(at).getTimezoneOffset();
  const slots: Slot[] = [
    { start: "07:00", face: "meridian", theme: "meridian-bone" },
    { start: "18:30", face: "halo", theme: "halo-dusk" },
    { start: "23:00", face: "numerals", theme: "numerals-blackout" },
  ];

  it("names the same entry as the server at every minute of a day", () => {
    const programmes: Programme[] = [
      { mode: "schedule", slots },
      { mode: "rotate", everyMin: 7, items: slots.map(({ face, theme }) => ({ face, theme })) },
      { mode: "rotate", everyMin: 1440, items: slots.map(({ face, theme }) => ({ face, theme })) },
    ];
    const day = new Date(2026, 5, 10).getTime();
    for (const programme of programmes) {
      for (let min = 0; min < 1440; min += 1) {
        const at = day + min * 60_000 + 20_000;
        const spot = programmePosition(programme, at, offset(at))!;
        const list = programme.mode === "schedule" ? programme.slots : programme.mode === "rotate" ? programme.items : [];
        expect(list[spot.index]).toMatchObject(activeLook({ programme }, at));
        // And the next one really starts after the wait it gives, not a minute before.
        expect(list[spot.next!]).toMatchObject(activeLook({ programme }, at + spot.minutes * 60_000));
        expect(list[spot.index]).toMatchObject(activeLook({ programme }, at + (spot.minutes - 1) * 60_000));
      }
    }
  });

  it("has no next entry when there is only one, and nothing when off", () => {
    expect(programmePosition({ mode: "schedule", slots: slots.slice(0, 1) }, HOUR, 0)).toEqual({ index: 0, next: null, minutes: 0 });
    expect(programmePosition({ mode: "off" }, HOUR, 0)).toBeNull();
  });

  it("offers only plans the server accepts", () => {
    for (const face of FACE_LIST) {
      const current = { face: face.key, theme: "phosphor" };
      for (const plan of [...schedulePlans(current, {}), ...rotationPlans()]) {
        expect(parseProgramme(plan.programme, undefined)).toEqual(plan.programme);
      }
    }
    const both = rotationPlans().find((p) => p.key === "both")!.programme;
    expect(both.mode === "rotate" && both.items.every((item) => FACE_LIST.find((f) => f.key === item.face)?.cyd)).toBe(true);
  });

  it("makes day light and night dark for every face, and keeps the palette in use", () => {
    for (const face of FACE_LIST) {
      for (const theme of ["phosphor", "tessera-riso"]) {
        const [day, night] = dayAndNight({ face: face.key, theme }, {});
        expect(uiTheme(screenTheme({ theme: day.theme }, face.key)).light, `${face.key} by day`).toBe(true);
        expect(uiTheme(screenTheme({ theme: night.theme }, face.key)).light, `${face.key} at night`).toBe(false);
        expect([day.theme, night.theme]).toContain(theme);
        expect([day.face, night.face]).toEqual([face.key, face.key]);
      }
    }
  });

  it("converts between the two kinds without losing a look", () => {
    const rotate = convertProgramme({ mode: "schedule", slots }, "rotate");
    expect(rotate).toEqual({ mode: "rotate", everyMin: 60, items: slots.map(({ face, theme }) => ({ face, theme })) });
    for (let n = 1; n <= 8; n += 1) {
      const items = Array.from({ length: n }, (_, i) => ({ face: FACE_LIST[i].key, theme: "amber" }));
      const back = convertProgramme({ mode: "rotate", everyMin: 5, items }, "schedule");
      expect(parseProgramme(back, undefined)).toEqual(back);
      expect(back?.mode === "schedule" && new Set(back.slots.map((s) => s.face)).size).toBe(n);
    }
    expect(convertProgramme({ mode: "off" }, "rotate")).toBeNull();
  });

  it("finds a free start time for a new entry", () => {
    expect(freeStart([])).toBe("07:00");
    expect(freeStart([{ start: "07:00", face: "halo", theme: "amber" }])).toBe("19:00");
    const list = [...slots];
    while (list.length < 8) {
      const start = freeStart(list);
      expect(list.map((s) => s.start)).not.toContain(start);
      list.push({ start, face: "halo", theme: "amber" });
    }
  });

  it("names palettes", () => {
    expect(paletteName("halo-dusk", [])).toBe("Dusk");
    expect(paletteName("custom", [])).toBe("Custom colours");
  });
});

describe("restore, in words", () => {
  const store = () => createDefaultStore(1_000_000);

  it("shows only where two feed orders part", () => {
    const order = (from: string, to: string) => {
      const line = describeChange({ key: "order", kind: "changed", label: "Feed order", from, to });
      return [line.from, line.to];
    };
    expect(order("automatic: A, B, C, D, E, F", "automatic: A, C, D, E, F, B")).toEqual(["A, then B, C, D and 2 more", "A, then C, D, E and 2 more"]);
    expect(order("automatic: A, B", "yours: B, A")).toEqual(["automatic, A, B", "your own order, B, A"]);
    expect(order("automatic: A, B", "yours: A, B")).toEqual(["automatic", "your own order"]);
  });

  it("says each change without internal keys", () => {
    const base = store();
    const file = createBackup(
      { ...base, title: "DESK", face: "halo", theme: "halo-dusk", orientation: "landscape", quiet: { start: "22:00", end: "06:00" }, programme: { mode: "schedule", slots: [{ start: "07:00", face: "meridian", theme: "meridian-bone" }] } },
      0,
    );
    const lines = restoreBackup(base, JSON.parse(JSON.stringify(file)), 0).changes.map((c) => describeChange(c));
    const by = Object.fromEntries(lines.map((l) => [l.key, l]));
    expect(by.theme).toMatchObject({ group: "Look", from: "Phosphor", to: "Dusk" });
    expect(by.face).toMatchObject({ group: "Look", from: "Classic", to: "Halo" });
    expect(by.programme).toMatchObject({ label: "Look schedule", from: "off", to: "07:00 Meridian in Bone" });
    expect(by.orientation).toMatchObject({ group: "Screens", from: "upright", to: "sideways" });
    expect(by.quiet).toMatchObject({ from: "off", to: "22:00 to 06:00" });
  });

  it("warns that a removed feed takes its usage along, and hides ids", () => {
    const line = describeChange({ key: "feeds.build-minutes", kind: "removed", label: "Feed Build minutes", from: "build-minutes" });
    expect(line).toMatchObject({ group: "Feeds", kind: "removed", warning: expect.stringContaining("deleted") as string });
    expect(line.from).toBeUndefined();
    expect(describeChange({ key: "feeds.x.limits", kind: "changed", label: "X: limits", from: "1 / 2 / 3", to: "4 / 5 / 6" }).to).toBe("4 an hour, 5 a day, 6 a week");
  });

  it("explains a file that is not a backup", () => {
    const error = (name: string, text: string, size = text.length) => (readBackupFile(name, size, text) as { error: string }).error;
    expect(error("a.json", "")).toContain("is empty");
    expect(error("cat.png", "\u0089PNG")).toContain("is not a settings backup");
    expect(error("b.json", '{"kind":"ai-usage')).toContain("cut short");
    expect(error("package.json", '{"name":"x"}')).toContain("not a settings backup from this monitor");
    expect(error("big.json", "{}", 9_000_000)).toContain("too large");
    expect(error("n.json", "null")).toContain("not a settings backup");
    expect(readBackupFile("ok.json", 50, `﻿{"kind":"${BACKUP_KIND}"}`)).toEqual({ file: { kind: BACKUP_KIND } });
  });
});

describe("addresses for other devices", () => {
  const face = (address: string, internal = false, family: string | number = "IPv4") => ({ address, internal, family });

  it("puts the home network first and leaves out bridges and link-local", () => {
    expect(
      reachableAddresses({
        lo: [face("127.0.0.1", true)],
        docker0: [face("172.17.0.1")],
        "br-1a2b": [face("172.18.0.1")],
        tailscale0: [face("100.71.1.2")],
        eth0: [face("203.0.113.9"), face("fe80::1", false, "IPv6")],
        wlan0: [face("192.168.1.80", false, 4), face("169.254.3.3")],
      }),
    ).toEqual([
      { address: "192.168.1.80", kind: "lan" },
      { address: "203.0.113.9", kind: "lan" },
      { address: "100.71.1.2", kind: "tailnet" },
    ]);
  });

  it("knows an address that only works on this computer", () => {
    for (const origin of ["http://localhost:43127", "http://127.0.0.1", "http://[::1]:3000", "http://app.localhost", "http://0.0.0.0:3000"]) expect(isLoopback(origin), origin).toBe(true);
    for (const origin of ["http://192.168.1.80:43127", "https://x.ts.net", "http://localhost.example.com", ""]) expect(isLoopback(origin), origin).toBe(false);
  });

  it("completes a typed address", () => {
    expect(toOrigin("192.168.1.80", 43127)).toBe("http://192.168.1.80:43127");
    expect(toOrigin(" 192.168.1.80:3000 ", 43127)).toBe("http://192.168.1.80:3000");
    expect(toOrigin("https://monitor.example.ts.net/config#x", 43127)).toBe("https://monitor.example.ts.net");
    expect(toOrigin("pi.local", null)).toBe("http://pi.local");
    for (const bad of ["", "192.168", "192.168.1.999", "two words", "http://", "user:pw@host"]) expect(toOrigin(bad, 43127), bad).toBeNull();
  });

  const server = { addresses: [{ address: "192.168.1.80", kind: "lan" as const }, { address: "100.71.1.2", kind: "tailnet" as const }], port: 43127 };
  it("swaps localhost for addresses a phone can open", () => {
    expect(phoneOrigins("http://192.168.1.80:43127", server)).toEqual(["http://192.168.1.80:43127"]);
    expect(phoneOrigins("http://localhost:43127", server)).toEqual(["http://192.168.1.80:43127", "http://100.71.1.2:43127"]);
    expect(phoneOrigins("http://localhost:43127", null)).toEqual([]);
  });

  it("gives the small display an address on its own Wi-Fi", () => {
    const home = { host: "192.168.1.80", port: "43127", path: "/api/device", https: false };
    expect(boardTarget("http://192.168.1.80:43127", null)).toEqual(home);
    expect(boardTarget("http://localhost:43127", server)).toEqual(home);
    expect(boardTarget("https://box.example.ts.net", server)).toEqual(home);
    expect(boardTarget("https://box.example.ts.net", null)).toBeNull();
    expect(boardTarget("https://usage.example.com", server)).toEqual({ host: "usage.example.com", port: "443", path: "/api/device", https: true });
  });
});

describe("settings search", () => {
  const entry = (section: string, label: string, extra: Partial<SearchEntry> = {}): SearchEntry => ({ section, sectionLabel: section, label, ...extra });
  const entries = [
    entry("Appearance", "Display face", { words: "Classic Halo Meridian" }),
    entry("Appearance", "Palette"),
    entry("Feeds", "Warn at", { context: "Claude" }),
    entry("Feeds", "Warn at", { context: "Codex" }),
    entry("Alerts", "Wait during quiet hours"),
    entry("Display", "Quiet hours", { words: "dims the screens" }),
    entry("Display", "12-hour clock"),
    entry("Account", "Change password"),
  ];
  const labels = (query: string) => searchSettings(entries, query).map((e) => e.label);

  it("puts the exact label first", () => {
    expect(labels("quiet hours")).toEqual(["Quiet hours", "Wait during quiet hours"]);
  });
  it("needs every word, and looks at the card around a control", () => {
    expect(searchSettings(entries, "codex warn").map((e) => e.context)).toEqual(["Codex"]);
    expect(labels("codex password")).toEqual([]);
  });
  it("finds options and other names for the same thing", () => {
    expect(labels("halo")).toEqual(["Display face"]);
    expect(labels("dark")).toContain("Palette");
    expect(labels("bedtime")).toContain("Quiet hours");
  });
  it("copes with nothing and with symbols", () => {
    expect(labels("  ")).toEqual([]);
    expect(labels("a(b")).toEqual([]);
  });
});

describe("small displays", () => {
  const now = 10 * HOUR;
  const device = { id: "usage-monitor-ab12", version: "0.6.0", digest: "a".repeat(64), seenAt: now - 5000 };
  const staged = (armed: boolean, digest: string): FirmwareStatus["staged"] => ({
    size: 1, sha256: "", digest, version: "0.8.0", built: "", board: "cyd-2432s029", uploadedAt: 0, armed, armedAt: armed ? now : null,
  });

  it("says how each one is doing", () => {
    expect(boardView(device, null, now).word).toBe("Connected");
    expect(boardView({ ...device, seenAt: now - 5 * 60_000 }, null, now)).toMatchObject({ state: "stale", detail: expect.stringContaining("5 minutes ago") as string });
    expect(boardView(device, staged(true, "b"), now).word).toBe("Updating");
    expect(boardView(device, staged(false, "b"), now).word).toBe("Connected");
    expect(boardView(device, staged(true, device.digest), now).word).toBe("Up to date");
    expect(boardView({ ...device, result: "err:auth" }, staged(true, "b"), now)).toMatchObject({ state: "crit", detail: expect.stringContaining("password") as string });
    expect(boardView({ ...device, result: "rolled-back" }, null, now).state).toBe("warn");
  });

  it("explains results it knows and passes on ones it does not", () => {
    expect(resultText("err:http 404")).toContain("404");
    expect(resultText("something-new")).toBe("something-new");
    expect([updateStep(null), updateStep(staged(false, "b")), updateStep(staged(true, "b"))]).toEqual([1, 2, 3]);
  });
});
