import { expect, it } from "vitest";
import { classify, remoteReasons, sendTelegram, transition } from "../scripts/health-watch.mjs";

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

it("words a second watcher's outage and recovery as reachability, not provider health", () => {
  let state = {};
  const messages = [];
  for (const sample of ["ok", "ok", "offline", "offline", "offline", "ok", "ok"]) {
    const result = transition(state, sample, remoteReasons);
    state = result.state;
    if (result.message) messages.push(result.message);
  }
  expect(messages).toEqual([remoteReasons.offline, remoteReasons.ok]);
});

const fakeToken = "12345:" + "x".repeat(25);

it("delivers a plain Telegram message and forbids redirects", async () => {
  const request = async (input: RequestInfo | URL, init?: RequestInit) => {
    expect(String(input)).toBe("https://api.telegram.org/bot" + fakeToken + "/sendMessage");
    expect(init?.redirect).toBe("error");
    expect(JSON.parse(String(init?.body))).toEqual({ chat_id: "-100123", text: "📊 Usage Monitor — Server unreachable." });
    return Response.json({ ok: true });
  };
  await sendTelegram(fakeToken, "-100123", "Server unreachable.", request);
});

it("rejects bad configuration and failed delivery without showing secrets", async () => {
  const fail = async () => { throw new Error(fakeToken); };
  await expect(sendTelegram(fakeToken + "/other", "123", "test", fail)).rejects.toThrow("Invalid Telegram");
  await expect(sendTelegram(fakeToken, "123", "test", fail)).rejects.toThrow(/^Telegram unavailable\.$/);
  await expect(sendTelegram(fakeToken, "123", "test", async () => Response.json({ ok: false }))).rejects.toThrow("did not confirm");
  await expect(sendTelegram(fakeToken, "123", "test", async () => new Response(fakeToken, { status: 403 }))).rejects.toThrow("HTTP 403");
});

it("routes to the selected Telegram topic and omits the general topic", async () => {
  const topics: unknown[] = [];
  const request = async (_input: RequestInfo | URL, init?: RequestInit) => {
    topics.push(JSON.parse(String(init?.body)).message_thread_id);
    return Response.json({ ok: true });
  };
  for (const topic of ["42", "1", ""]) await sendTelegram(fakeToken, "-100123", "test", request, topic);
  await expect(sendTelegram(fakeToken, "-100123", "test", request, "bogus")).rejects.toThrow("Invalid Telegram topic");
  expect(topics).toEqual([42, undefined, undefined]);
});
