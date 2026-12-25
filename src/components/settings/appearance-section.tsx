"use client";

import { cydFace, FACE_LIST, findFace } from "@/lib/faces";
import { faceColorways, phosphor, screenTheme, THEME_PRESETS, type ThemeSpec } from "@/lib/theme";
import { panelStyle, wellStyle } from "./controls";
import { useConfig } from "./use-config";

/** How the screens look: face, palette, custom colours, and a small preview. */
export function AppearanceSection() {
  const { busy, customBg, customGlow, faceKey, onCustomColor, onFace, onTheme, themeKey, title } =
    useConfig();

  const themeStore = { theme: themeKey, customBg, customGlow };
  /** The palette the mini swatch renders with — updates live while picking. */
  const activeTheme: ThemeSpec = screenTheme(themeStore, faceKey);
  /** What the CYD paints: the face it draws (classic when its firmware lacks this one) decides the palette. */
  const cydTheme: ThemeSpec = screenTheme(themeStore, cydFace(faceKey));
  const faceSpec = findFace(faceKey);
  const ownColorways = faceColorways(faceKey);

  return (
    <section className="rounded-sm p-4" style={panelStyle}>
      <h2 className="text-[11px] tracking-[0.22em]" style={{ color: phosphor.accent }}>
        APPEARANCE
      </h2>
      <div className="mt-3 rounded-sm p-3" style={wellStyle}>
        <span className="text-[11px] tracking-[0.16em]" style={{ color: phosphor.dim }}>
          DISPLAY FACE
        </span>
        <p className="mt-1 text-[11px]" style={{ color: phosphor.dim }}>
          The look of both screens. The phone draws every face; the CYD draws the ones marked CYD and
          shows Classic for the rest. Picking a face also picks its first colorway.
        </p>
        <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3" role="radiogroup" aria-label="Display face">
          {FACE_LIST.map((face) => {
            const active = faceKey === face.key;
            return (
              <button
                key={face.key}
                type="button"
                role="radio"
                aria-checked={active}
                disabled={busy}
                onClick={() => void onFace(face.key)}
                className="rounded-sm px-2 py-2 text-left transition-opacity focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--ring)] disabled:opacity-40"
                style={{
                  background: active ? `${phosphor.glow}18` : "transparent",
                  border: `1px solid ${active ? phosphor.glow : phosphor.line}`,
                }}
              >
                <span className="flex items-center justify-between gap-2 text-[11px] tracking-[0.12em]" style={{ color: active ? phosphor.glow : phosphor.text }}>
                  {face.name.toUpperCase()}
                  <span className="text-[9px] tracking-[0.1em]" style={{ color: phosphor.dim }}>
                    {face.cyd ? "PHONE + CYD" : "PHONE"}
                  </span>
                </span>
                <span className="mt-1 block text-[10px] leading-snug" style={{ color: phosphor.dim }}>
                  {face.pitch}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="mt-3 rounded-sm p-3" style={wellStyle}>
        <span className="text-[11px] tracking-[0.16em]" style={{ color: phosphor.dim }}>
          DISPLAY THEME
        </span>
        <p className="mt-1 text-[11px]" style={{ color: phosphor.dim }}>
          Palette for the device LCD and the web preview. The device repaints on its next poll.
        </p>
        {ownColorways.length > 0 && (
          <>
            <span className="mt-2 block text-[10px] tracking-[0.16em]" style={{ color: phosphor.dim }}>
              {faceSpec.name.toUpperCase()} COLORWAYS
            </span>
            <div className="mt-1 flex gap-2" role="radiogroup" aria-label={`${faceSpec.name} colorways`}>
              {ownColorways.map((preset) => {
                const active = themeKey === preset.key;
                return (
                  <button
                    key={preset.key}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    disabled={busy}
                    title={preset.name}
                    onClick={() => void onTheme(preset.key)}
                    className="flex-1 rounded-sm px-2 py-2 text-[11px] tracking-[0.12em] transition-opacity focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--ring)] disabled:opacity-40"
                    style={{
                      background: preset.bg,
                      border: `1px solid ${active ? preset.glow : phosphor.line}`,
                      color: preset.inkOnPanel ? preset.panel : preset.text,
                      boxShadow: active ? `inset 0 0 0 1px ${preset.glow}` : "none",
                    }}
                  >
                    <span
                      aria-hidden="true"
                      className="mb-1 block h-3 w-full rounded-sm"
                      style={{
                        background: `linear-gradient(90deg, ${preset.panel} 25%, ${preset.glow} 25%, ${preset.glow} 50%, ${preset.accent} 50%, ${preset.accent} 75%, ${preset.crit} 75%)`,
                      }}
                    />
                    {preset.name.toUpperCase()}
                  </button>
                );
              })}
            </div>
            <span className="mt-3 block text-[10px] tracking-[0.16em]" style={{ color: phosphor.dim }}>
              CLASSIC PALETTES
            </span>
          </>
        )}
        <div
          className="mt-2 flex flex-wrap gap-2"
          role="radiogroup"
          aria-label="Display theme"
        >
          {THEME_PRESETS.map((preset) => {
            const active = themeKey === preset.key;
            return (
              <button
                key={preset.key}
                type="button"
                role="radio"
                aria-checked={active}
                disabled={busy}
                title={preset.name}
                onClick={() => void onTheme(preset.key)}
                className="flex-1 rounded-sm px-2 py-2 text-[11px] tracking-[0.12em] transition-opacity focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--ring)] disabled:opacity-40"
                style={{
                  background: active ? `${preset.glow}22` : preset.bg,
                  border: `1px solid ${active ? preset.glow : phosphor.line}`,
                  color: active ? preset.glow : preset.dim,
                }}
              >
                <span
                  aria-hidden="true"
                  className="mb-1 block h-3 w-full rounded-sm"
                  style={{
                    background: `linear-gradient(90deg, ${preset.bg} 33%, ${preset.glow} 33%, ${preset.glow} 66%, ${preset.accent} 66%)`,
                  }}
                />
                {preset.name.toUpperCase()}
              </button>
            );
          })}
          <button
            type="button"
            role="radio"
            aria-checked={themeKey === "custom"}
            disabled={busy}
            onClick={() => void onTheme("custom")}
            className="flex-1 rounded-sm px-2 py-2 text-[11px] tracking-[0.12em] transition-opacity focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--ring)] disabled:opacity-40"
            style={{
              background: themeKey === "custom" ? `${activeTheme.glow}22` : "transparent",
              border: `1px solid ${themeKey === "custom" ? activeTheme.glow : phosphor.line}`,
              color: themeKey === "custom" ? activeTheme.glow : phosphor.dim,
            }}
          >
            <span
              aria-hidden="true"
              className="mb-1 block h-3 w-full rounded-sm"
              style={{
                background: `linear-gradient(90deg, ${activeTheme.bg} 33%, ${activeTheme.glow} 33%, ${activeTheme.glow} 66%, ${activeTheme.accent} 66%)`,
              }}
            />
            CUSTOM
          </button>
        </div>

        {themeKey === "custom" && (
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <label className="flex items-center justify-between gap-3 rounded-sm p-2" style={{ background: phosphor.panel, border: `1px solid ${phosphor.line}` }}>
              <span className="text-[11px] tracking-[0.16em]" style={{ color: phosphor.dim }}>
                BACKGROUND
              </span>
              <input
                type="color"
                value={customBg}
                disabled={busy}
                onChange={(event) => void onCustomColor("bg", event.target.value)}
                className="h-8 w-14 cursor-pointer rounded-sm"
                aria-label="Custom background color"
              />
            </label>
            <label className="flex items-center justify-between gap-3 rounded-sm p-2" style={{ background: phosphor.panel, border: `1px solid ${phosphor.line}` }}>
              <span className="text-[11px] tracking-[0.16em]" style={{ color: phosphor.dim }}>
                GLOW / ACCENT
              </span>
              <input
                type="color"
                value={customGlow}
                disabled={busy}
                onChange={(event) => void onCustomColor("glow", event.target.value)}
                className="h-8 w-14 cursor-pointer rounded-sm"
                aria-label="Custom glow color"
              />
            </label>
            <p className="text-[11px] sm:col-span-2" style={{ color: phosphor.dim }}>
              Panel, line, text, and dim shades derive from these two. Warn/crit stay amber/red.
            </p>
          </div>
        )}

        <div
          className="mt-3 rounded-sm p-3"
          style={{
            background: cydTheme.bg,
            border: `1px solid ${cydTheme.line}`,
            fontFamily: "var(--font-lcd)",
          }}
          aria-hidden="true"
        >
          <div className="flex items-center justify-between text-[10px]" style={{ color: cydTheme.glow }}>
            <span>{(title || "USAGE MONITOR").toUpperCase()}</span>
            <span style={{ color: cydTheme.text }}>18:52:08</span>
          </div>
          <div className="mt-2 flex flex-col gap-1.5">
            {[
              { n: "CLAUDE", p: 82, lv: cydTheme.crit },
              { n: "Z.AI", p: 23, lv: cydTheme.glow },
              { n: "CURSOR", p: 47, lv: cydTheme.warn },
            ].map((row) => (
              <div key={row.n} className="flex items-center gap-2">
                <span className="w-16 text-[9px]" style={{ color: cydTheme.text }}>
                  {row.n}
                </span>
                <div
                  className="h-2 flex-1 rounded-sm"
                  style={{ background: cydTheme.panel }}
                >
                  <div
                    className="h-2 rounded-sm"
                    style={{ width: `${row.p}%`, background: row.lv }}
                  />
                </div>
                <span className="w-8 text-right text-[9px]" style={{ color: cydTheme.dim }}>
                  {row.p}%
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
