import type { ThemeSpec } from "@/lib/theme";

/** A palette at work: its background, a panel with text on it, and one meter per level with the accent mark. */
export function PaletteSwatch({ spec }: { spec: ThemeSpec }) {
  return (
    <svg viewBox="0 0 120 56" className="block w-full" aria-hidden="true" preserveAspectRatio="xMidYMid slice">
      <rect width={120} height={56} fill={spec.bg} />
      <rect x={6} y={6} width={50} height={44} rx={3} fill={spec.panel} stroke={spec.line} />
      <text x={12} y={25} fontSize={16} fill={spec.text} fontFamily="var(--font-lcd)">
        62%
      </text>
      <rect x={12} y={32} width={26} height={3} rx={1.5} fill={spec.dim} />
      <rect x={12} y={39} width={16} height={3} rx={1.5} fill={spec.accent} />
      {(["glow", "warn", "crit"] as const).map((role, i) => (
        <g key={role}>
          <rect x={64} y={9 + i * 15} width={50} height={8} rx={1.5} fill={spec.line} />
          <rect x={64} y={9 + i * 15} width={[22, 36, 47][i]} height={8} rx={1.5} fill={spec[role]} />
        </g>
      ))}
    </svg>
  );
}
