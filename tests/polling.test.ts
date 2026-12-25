// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { usePageTimer } from "@/components/phone/use-page-timer";
import { useOverlayFeed } from "@/components/overlay/use-overlay-feed";

let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const storage = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    setItem: (k: string, v: string) => storage.set(k, v),
    getItem: (k: string) => storage.get(k) ?? null,
    removeItem: (k: string) => storage.delete(k),
  });
  root = createRoot(document.createElement("div"));
});
afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it.each([20_000, 0])("keeps the %i navigation deadline across 8s polls", (every) => {
  const turn = vi.fn();
  function Display({ poll }: { poll: number }) {
    usePageTimer(false, every, "codex", 1, () => turn(poll));
    return null;
  }
  const deadline = every || 60_000;
  for (let t = 0; t < deadline; t += 8000) {
    act(() => root.render(createElement(Display, { poll: t })));
    expect(turn).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(Math.min(8000, deadline - t)));
  }
  expect(turn).toHaveBeenCalledExactlyOnceWith(deadline - 4000);
});

it.each([401, 403])("clears the OBS frame and cache on %i even when offline afterwards", async (status) => {
  const fetcher = vi.fn()
    .mockResolvedValueOnce(Response.json({ f: [], i: 8000 }))
    .mockResolvedValueOnce(new Response(null, { status }))
    .mockRejectedValue(new Error("offline"));
  vi.stubGlobal("fetch", fetcher);
  const observe = vi.fn();
  function Overlay() {
    observe(useOverlayFeed());
    return null;
  }
  await act(async () => root.render(createElement(Overlay)));
  expect(localStorage.getItem("overlay-last")).toBeTruthy();
  await act(async () => vi.advanceTimersByTimeAsync(8000).then(() => {}));
  expect(localStorage.getItem("overlay-last")).toBeNull();
  await act(async () => vi.advanceTimersByTimeAsync(2000).then(() => {}));
  expect(observe).toHaveBeenLastCalledWith({ live: false, locked: true, payload: null });
});
