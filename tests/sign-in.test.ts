import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { isSessionRefusal } from "@/components/auth/session";
import { arcBlock, atRest, clockText, dialPoint, litSegments, stepNeedle, type Needle } from "@/lib/needle";
import { passwordStrength } from "@/lib/password-strength";
import { hasImpossibleCodeChar, readSetupCode, SETUP_CODE_CHARS } from "@/lib/setup-code";

describe("reading a setup code", () => {
  it("accepts lowercase, spaces, dashes and more than fits", () => {
    expect(readSetupCode("abcd-efgh")).toBe("ABCDEFGH");
    expect(readSetupCode(" ab cd ef gh ")).toBe("ABCDEFGH");
    expect(readSetupCode("ABCDEFGHJK")).toBe("ABCDEFGH");
    expect(readSetupCode("ab")).toBe("AB");
  });

  it("finds the code in a pasted log line", () => {
    expect(readSetupCode("  FIRST-RUN SETUP CODE: K7MN-2XYZ")).toBe("K7MN2XYZ");
    expect(readSetupCode("usage-monitor  |   FIRST-RUN SETUP CODE: K7MN-2XYZ\n")).toBe("K7MN2XYZ");
  });

  it("drops characters no code contains, and says so", () => {
    expect(readSetupCode("O0A1IL2")).toBe("A2");
    expect(hasImpossibleCodeChar("AB0")).toBe(true);
    expect(hasImpossibleCodeChar("AB-2")).toBe(false);
    expect(hasImpossibleCodeChar("FIRST-RUN SETUP CODE: K7MN-2XYZ")).toBe(false);
  });

  it("knows the same alphabet as the server", () => {
    const server = readFileSync(path.join(__dirname, "../src/lib/admin-auth.ts"), "utf8");
    expect(server).toContain(`SETUP_CODE_ALPHABET = "${SETUP_CODE_CHARS}"`);
  });
});

describe("noticing that a session ended", () => {
  const at = (url: string, status = 401) => isSessionRefusal(url, status, "http://monitor.ts.net");

  it("listens for a 401 from the app's own API", () => {
    expect(at("http://monitor.ts.net/api/config")).toBe(true);
    expect(at("/api/collect")).toBe(true);
  });

  it("ignores wrong passwords, other statuses and other places", () => {
    expect(at("http://monitor.ts.net/api/auth/login")).toBe(false);
    expect(at("http://monitor.ts.net/api/config", 403)).toBe(false);
    expect(at("http://elsewhere.test/api/config")).toBe(false);
    expect(at("http://monitor.ts.net/display")).toBe(false);
  });
});

describe("password strength", () => {
  const level = (password: string) => passwordStrength(password, 8).level;

  it("counts down to the minimum", () => {
    expect(passwordStrength("", 8)).toMatchObject({ level: 0, advice: "Use at least 8 characters." });
    expect(passwordStrength("abcdefg", 8).advice).toBe("1 more character needed.");
  });

  it("is not fooled by common words, runs, repeats and usual swaps", () => {
    for (const weak of ["password", "P@ssw0rd1", "password2026", "12345678", "aaaaaaaaaaaa", "abcdefghijkl", "qwerty123", "xkxkxkxkxkxk", "Welcome2024!"]) {
      expect(level(weak), weak).toBe(1);
    }
  });

  it("rewards length over symbols", () => {
    // Counted as words, not as 28 random characters.
    expect(level("maple river socks")).toBe(2);
    expect(level("correct horse battery staple")).toBe(3);
    expect(level("correct horse battery staple orbit violin")).toBe(4);
    expect(level("correct horse battery staple")).toBeGreaterThan(level("Tr0ub4d&"));
    expect(level("kV9#mQ2$xL7!pR4z")).toBe(4);
  });
});

describe("the needle", () => {
  const run = (needle: Needle, target: number, seconds: number, dt: number) => {
    let peak = needle.at;
    for (let t = 0; t < seconds; t += dt) {
      needle = stepNeedle(needle, target, dt);
      peak = Math.max(peak, needle.at);
    }
    return { needle, peak };
  };

  it("overshoots a little, then settles on the reading", () => {
    const { needle, peak } = run({ at: 0, speed: 0 }, 0.5, 1.5, 1 / 60);
    expect(peak).toBeGreaterThan(0.51);
    expect(peak).toBeLessThan(0.6);
    expect(atRest(needle, 0.5)).toBe(true);
  });

  it("stops at the ends of the scale, even after a long gap", () => {
    const { needle, peak } = run({ at: 0.5, speed: 40 }, 1, 2, 1 / 60);
    expect(peak).toBeLessThanOrEqual(1.02);
    expect(atRest(needle, 1)).toBe(true);
    const after = stepNeedle({ at: 0, speed: 0 }, 1, 3600);
    expect(Number.isFinite(after.at)).toBe(true);
  });

  it("moves the same at 60 and 120 frames a second", () => {
    const slow = run({ at: 0, speed: 0 }, 1, 0.2, 1 / 60).needle.at;
    const fast = run({ at: 0, speed: 0 }, 1, 0.2, 1 / 120).needle.at;
    expect(Math.abs(slow - fast)).toBeLessThan(0.03);
  });

  it("lights whole segments", () => {
    expect([-0.01, 0, 0.5, 1, 1.02].map((at) => litSegments(at, 40))).toEqual([0, 0, 20, 40, 40]);
  });

  it("draws clockwise from straight up", () => {
    expect(dialPoint(100, 100, 50, 0)).toEqual([100, 50]);
    expect(dialPoint(100, 100, 50, 90)).toEqual([150, 100]);
    expect(arcBlock(0, 0, 10, 20, 0, 90)).toBe("M0 -20A20 20 0 0 1 20 0L10 0A10 10 0 0 0 0 -10Z");
  });

  it("writes a countdown", () => {
    expect([0, 0.2, 27, 60, 899.5].map(clockText)).toEqual(["0:00", "0:01", "0:27", "1:00", "15:00"]);
  });
});
