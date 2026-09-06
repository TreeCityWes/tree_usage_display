import { describe, expect, it } from "vitest";
import { advanceClock } from "../src/lib/clock";

describe("server-synchronized display clock", () => {
  it("ticks between eight-second polls", () => {
    expect(advanceClock("19:20:30", 999)).toBe("19:20:30");
    expect(advanceClock("19:20:30", 1000)).toBe("19:20:31");
    expect(advanceClock("19:20:30", 7000)).toBe("19:20:37");
  });
  it("catches up after delayed callbacks and crosses midnight", () => {
    expect(advanceClock("23:59:58", 5000)).toBe("00:00:03");
    expect(advanceClock("10:00:00", 86_465_000)).toBe("10:01:05");
  });
  it("rejects malformed time and keeps a placeholder before synchronization", () => {
    for (const value of [undefined, "--:--:--", "24:00:00", "01:60:00", "01:00:60", "1:02:03", "10:00:00x"]) {
      expect(advanceClock(value, 1000)).toBe("--:--:--");
    }
  });
  it("does not run backwards for invalid elapsed time", () => {
    expect(advanceClock("10:00:00", -1000)).toBe("10:00:00");
    expect(advanceClock("10:00:00", Number.NaN)).toBe("10:00:00");
  });
});
