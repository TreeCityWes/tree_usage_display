import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { clockPx } from "@/lib/phone-chrome";
import { THEME_PRESETS, type ThemeSpec } from "@/lib/theme";

const spec = (THEME_PRESETS as unknown as ThemeSpec[])[0];

/** A browser whose LCD face (a fallback, say) draws wider than the 0.6 em estimate. */
function stubWideCanvas(advance: number) {
  const ctx = {
    font: "",
    measureText(text: string) {
      const px = Number(/(\d+(?:\.\d+)?)px/.exec(this.font)?.[1] ?? 0);
      return { width: text.length * px * advance };
    },
  };
  vi.stubGlobal("document", { documentElement: {}, createElement: () => ({ getContext: () => ctx }) });
  vi.stubGlobal("getComputedStyle", () => ({ getPropertyValue: () => "Wide Face" }));
}

describe("PhoneHeader before it is measured", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it("fits the clock against the estimate, as the server does, so the hydrating render matches", async () => {
    vi.resetModules();
    stubWideCanvas(0.7);
    const { lcdTextWidth } = await import("@/lib/measure");
    const { PhoneHeader } = await import("@/components/phone-chrome");
    // The stub is live: against this face the portrait clock would have to shrink.
    const measuredPx = clockPx(false, 22, lcdTextWidth);
    const estimatePx = clockPx(false);
    expect(measuredPx).toBeLessThan(estimatePx);
    // An unmeasured header (width 0: the server render and the client's hydrating render) uses the estimate.
    const html = renderToStaticMarkup(
      createElement(PhoneHeader, {
        spec,
        title: "USAGE MONITOR",
        link: { text: "SYNCING", tone: "dim" },
        landscape: false,
        vw: 0,
        hairline: { kind: "empty" },
      }),
    );
    expect(html).toContain(`font-size:${estimatePx}px`);
    expect(html).not.toContain(`font-size:${measuredPx}px`);
    // And the title falls back to the CSS clamp, not a measured size.
    expect(html).toContain("clamp(14px, 5.2vw, 26px)");
  });
});
