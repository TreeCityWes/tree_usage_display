// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { Subscriptions } from "@/components/insights/subscriptions";

it("saves a monthly price in cents and clears the report if the session expires", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const report = (cents: number | null) => Response.json({
    plans: [{ id: "codex", label: "Codex", meters: [], cents }],
    totalCents: cents ?? 0, priced: cents === null ? 0 : 1, reviewCents: 0,
  });
  const fetcher = vi.fn().mockResolvedValueOnce(report(null)).mockResolvedValueOnce(Response.json({}))
    .mockResolvedValueOnce(report(1999)).mockResolvedValueOnce(new Response(null, { status: 401 }));
  vi.stubGlobal("fetch", fetcher);
  try {
    await act(async () => root.render(createElement(Subscriptions)));
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    act(() => host.querySelector("button")!.click());
    const input = host.querySelector("input")!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "19.99");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => host.querySelector("form")!.requestSubmit());
    expect(JSON.parse(fetcher.mock.calls[1][1].body)).toEqual({ feeds: [{ id: "codex", monthlyCents: 1999 }] });
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(host.textContent).toContain("$19.99/mo");
    await act(async () => { await vi.advanceTimersByTimeAsync(300_000); });
    expect(host.textContent).toBe("");
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});
