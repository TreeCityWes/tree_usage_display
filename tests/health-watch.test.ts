import { expect, it } from "vitest";
import { classify, transition } from "../scripts/health-watch.mjs";

it("detects stalled collection even when a provider is already degraded", () => {
  expect(classify({ state: "degraded", ageMs: 6000 })).toBe("degraded");
  expect(classify({ state: "degraded", ageMs: 360000 })).toBe("stale");
  expect(classify({ state: "ok", ageMs: 0, ready: false })).toBe("unready");
  expect(classify({ state: "paused", ageMs: null })).toBe("paused");
});

it("announces persistent outages, worsening conditions and recovery once each", () => {
  let state = {};
  const messages = [];
  for (const sample of ["ok", "ok", "offline", "ok", "degraded", "degraded", "degraded", "offline", "offline", "ok", "ok", "ok"]) {
    const result = transition(state, sample);
    state = result.state;
    if (result.message) messages.push(result.message);
  }
  expect(messages).toEqual(["One or more providers need attention.", "Server unreachable.", "Collection and providers are healthy again."]);
});

it("still reports a second problem when another provider has a long-running failure", () => {
  const sample = classify({ state: "degraded", ageMs: 1, problems: 2 });
  expect(transition({ sample, sent: "degraded" }, sample).message).toBe("2 providers need attention.");
});
