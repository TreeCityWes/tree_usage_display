import { describe, expect, it } from "vitest";
import { FACE_FILTERS, facesFor, lightColorway, ownTheme } from "@/components/appearance/face-notes";
import { FACE_LIST } from "@/lib/faces";
import { isValidThemeKey } from "@/lib/theme";

describe("face filters", () => {
  it("puts every face under a mood, so a new one is not left out", () => {
    const moods = new Set((["quiet", "playful", "dense"] as const).flatMap((f) => facesFor(f).map((face) => face.key)));
    expect([...moods].sort()).toEqual(FACE_LIST.map((f) => f.key).sort());
  });

  it("has something under every filter, and only faces the CYD draws under that one", () => {
    for (const { key } of FACE_FILTERS) expect(facesFor(key).length, key).toBeGreaterThan(0);
    expect(facesFor("cyd").every((f) => f.cyd)).toBe(true);
  });

  it("shows a face in a palette that can be stored, a pale one under Light", () => {
    for (const { key } of FACE_LIST) expect(isValidThemeKey(ownTheme(key, "all"))).toBe(true);
    for (const { key } of facesFor("light")) expect(ownTheme(key, "light")).toBe(lightColorway(key)?.key);
    expect(ownTheme("meridian", "light")).toBe("meridian-bone");
  });
});
