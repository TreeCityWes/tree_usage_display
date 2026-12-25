import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { contrastRatio } from "@/lib/contrast";
import { cydFace, DEFAULT_FACE_KEY, FACE_KEYS, FACE_LIST, findFace, isValidFaceKey } from "@/lib/faces";
import { toDevicePayload } from "@/lib/quotas";
import { createDefaultStore, migrateStore } from "@/lib/seed";
import {
  COLORWAYS,
  faceColorways,
  findThemePreset,
  isValidThemeKey,
  resolveTheme,
  screenTheme,
  THEME_PRESETS,
  THEME_ROLES,
  themeFromWire,
  themeWireHex,
} from "@/lib/theme";
import type { Store } from "@/lib/types";

const T0 = Date.UTC(2026, 10, 26, 12, 0, 0);
const store = (overrides: Partial<Store> = {}): Store => ({ ...createDefaultStore(T0), ...overrides });

describe("faces", () => {
  it("lists classic first, with unique keys", () => {
    expect(FACE_KEYS[0]).toBe(DEFAULT_FACE_KEY);
    expect(new Set(FACE_KEYS).size).toBe(FACE_KEYS.length);
    expect(FACE_KEYS).toHaveLength(18);
  });

  it("marks the faces the CYD firmware draws", () => {
    expect(FACE_LIST.filter((f) => f.cyd).map((f) => f.key)).toEqual([
      "classic",
      "signal-plan",
      "drawer-meters",
      "filament-bay",
      "flood",
      "numerals",
      "canopy",
      "departures",
    ]);
  });

  it("falls back to classic for unknown keys, and on the CYD for phone-only faces", () => {
    expect(findFace(undefined).key).toBe("classic");
    expect(findFace("nope").key).toBe("classic");
    expect(isValidFaceKey("halo")).toBe(true);
    expect(isValidFaceKey("Halo")).toBe(false);
    expect(cydFace("halo")).toBe("classic");
    expect(cydFace("flood")).toBe("flood");
    expect(cydFace("canopy")).toBe("canopy");
    expect(cydFace("nope")).toBe("classic");
  });
});

describe("colorways", () => {
  it("gives every face but classic at least two colorways with nine hex roles", () => {
    for (const face of FACE_LIST) {
      const own = faceColorways(face.key);
      if (face.key === "classic") expect(own).toHaveLength(0);
      else expect(own.length).toBeGreaterThanOrEqual(2);
    }
    for (const c of COLORWAYS) {
      expect(isValidFaceKey(c.face)).toBe(true);
      for (const role of THEME_ROLES) expect(c[role]).toMatch(/^#[0-9a-f]{6}$/);
    }
  });

  it("keeps theme keys unique and storable", () => {
    const keys = [...THEME_PRESETS, ...COLORWAYS].map((c) => c.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const key of keys) expect(isValidThemeKey(key)).toBe(true);
    expect(findThemePreset("halo-dusk")?.name).toBe("Dusk");
    expect(resolveTheme({ theme: "flood-volt" }).glow).toBe("#3affc5");
  });

  it("round-trips every colorway through the wire format", () => {
    for (const c of COLORWAYS) {
      const back = themeFromWire(themeWireHex(c));
      for (const role of THEME_ROLES) expect(back[role]).toBe(c[role]);
    }
  });

  it("marks exactly the light-card colorways ink-on-panel", () => {
    expect(COLORWAYS.filter((c) => c.inkOnPanel).map((c) => c.face)).toEqual([
      "flight-deck",
      "flight-deck",
      "assay-bank",
      "assay-bank",
    ]);
    // On those, text is ink for the card: it reads on the panel, not on the background.
    for (const c of COLORWAYS.filter((c) => c.inkOnPanel)) {
      expect(contrastRatio(c.text, c.panel)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(c.text, c.bg)).toBeLessThan(3);
    }
  });

  it("swaps an ink-on-panel colorway for a readable dark palette away from its face", () => {
    const night = { theme: "flight-deck-night" };
    const own = screenTheme(night, "flight-deck");
    expect(own.panel).toBe("#e6debf");
    const away = screenTheme(night, "classic");
    expect(away.key).toBe("flight-deck-night");
    expect(away.bg).toBe("#122135");
    expect(contrastRatio(away.text, away.bg)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(away.text, away.panel)).toBeGreaterThanOrEqual(4.5);
    // Every other theme is the stored one on every face.
    expect(screenTheme({ theme: "halo-dusk" }, "classic")).toEqual(resolveTheme({ theme: "halo-dusk" }));
    expect(screenTheme({}, "halo")).toEqual(THEME_PRESETS[0]);
  });
});

describe("device payload", () => {
  it("omits fc and ph on a classic store", () => {
    const payload = toDevicePayload(store(), T0);
    expect(payload).not.toHaveProperty("fc");
    expect(payload).not.toHaveProperty("ph");
    expect(payload.th).toBe(themeWireHex(THEME_PRESETS[0]));
  });

  it("sends the face, and one palette when both screens paint the same", () => {
    const payload = toDevicePayload(store({ face: "filament-bay", theme: "filament-bay-vfd" }), T0);
    expect(payload.fc).toBe("filament-bay");
    expect(payload.th).toBe(themeWireHex(resolveTheme({ theme: "filament-bay-vfd" })));
    expect(payload).not.toHaveProperty("ph");
  });

  it("gives the CYD the dark variant and the phone the card palette for an ink-on-panel face", () => {
    const s = store({ face: "flight-deck", theme: "flight-deck-night" });
    const payload = toDevicePayload(s, T0);
    expect(payload.fc).toBe("flight-deck");
    expect(payload.th).toBe(themeWireHex(screenTheme(s, "classic")));
    expect(payload.ph).toBe(themeWireHex(resolveTheme(s)));
  });

  it("drops a face key this server does not know", () => {
    expect(toDevicePayload(store({ face: "retro" }), T0)).not.toHaveProperty("fc");
  });
});

describe("migrateStore", () => {
  it("drops an unknown face and keeps a known one", () => {
    expect(migrateStore(store({ face: "retro" }), T0).face).toBeUndefined();
    expect(migrateStore(store({ face: "halo" }), T0).face).toBe("halo");
  });
});

describe("/api/config face", () => {
  let storeDir: string;
  const originalToken = process.env.QUOTA_TOKEN;
  const AUTH = { "x-quota-token": "test-admin", "content-type": "application/json" };
  const patch = (body: unknown) =>
    new Request("http://localhost/api/config", { method: "PATCH", headers: AUTH, body: JSON.stringify(body) });

  beforeEach(async () => {
    storeDir = await mkdtemp(path.join(os.tmpdir(), "faces-test-"));
    process.env.STORE_DIR = storeDir;
    process.env.QUOTA_TOKEN = "test-admin";
    vi.resetModules();
  });

  afterEach(async () => {
    delete process.env.STORE_DIR;
    if (originalToken === undefined) delete process.env.QUOTA_TOKEN;
    else process.env.QUOTA_TOKEN = originalToken;
    await rm(storeDir, { recursive: true, force: true });
  });

  it("stores a face with its colorway, rejects junk, and drops the key for classic", async () => {
    const { GET, PATCH } = await import("../src/app/api/config/route");
    const { readStore } = await import("../src/lib/store");
    type Body = { face: string; theme: string; faceKeys: string[] };

    const fresh = (await (await GET(new Request("http://localhost/api/config", { headers: AUTH }))).json()) as Body;
    expect(fresh.face).toBe("classic");
    expect(fresh.faceKeys).toEqual(FACE_KEYS);

    const set = (await (await PATCH(patch({ face: "halo", theme: "halo-acid" }))).json()) as Body;
    expect(set).toMatchObject({ face: "halo", theme: "halo-acid" });

    for (const bad of ["retro", 3, null]) expect((await PATCH(patch({ face: bad }))).status).toBe(400);
    expect((await readStore()).face).toBe("halo");

    await PATCH(patch({ face: "classic" }));
    expect(await readStore()).not.toHaveProperty("face");
  });
});
