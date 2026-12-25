import { screenTheme } from "@/lib/theme";
import type { Look } from "@/lib/types";
import { useConfig } from "./use-config";

/** A look at a glance: its palette on a tiny screen. `fill` stretches it over its parent. */
export function LookThumb({ look, fill, className }: { look: Look; fill?: boolean; className?: string }) {
  const { config, customBg, customGlow } = useConfig();
  const spec = screenTheme({ theme: look.theme, customBg, customGlow, savedThemes: config?.savedThemes }, look.face);
  const bars = [
    [70, spec.warn],
    [40, spec.glow],
    [88, spec.accent],
  ] as const;
  return (
    <span
      aria-hidden="true"
      className={`${fill ? "absolute inset-0" : "h-12 w-16 shrink-0 rounded-sm border border-edge"} flex flex-col justify-center gap-1 overflow-hidden px-1.5 ${className ?? ""}`}
      style={{ background: spec.bg }}
    >
      {bars.map(([width, color]) => (
        <span key={width} className="block h-1.5 w-full max-w-16 rounded-[1px]" style={{ background: "inkOnPanel" in spec ? spec.panel : spec.line }}>
          <span className="block h-full rounded-[1px]" style={{ width: `${width}%`, background: color }} />
        </span>
      ))}
    </span>
  );
}
