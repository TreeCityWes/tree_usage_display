import { Fragment } from "react";
import {
  cydFaceClampPct, cydFaceEta, cydFaceEtaInk, cydFaceLevelInk, cydFaceMuted, cydFaceTextInk, panelSize,
  type CydFacePreviewProps,
} from "@/lib/cyd-face";
import { filamentBayLayout } from "@/lib/cyd-faces/filament-bay-layout";
import { dialWindow, durShort, etaFit, feedStateWord, fitTft, rosterFeedIn, tftWidth } from "@/lib/roster-layout";
import { digitLayout, digitMetrics, litCount } from "@/lib/segments";
import { unlitColor } from "@/lib/theme";

function Label({ x, y, width, color, value }: {
  x: number; y: number; width: number; color: string; value: string;
}) {
  const text = fitTft(value, width, 2, 40);
  return text && (
    <text x={x} y={y + 1} dominantBaseline="text-before-edge" fill={color}
      textLength={tftWidth(text, 2)} lengthAdjust="spacingAndGlyphs">{text}</text>
  );
}

export function FilamentBayCydFace({ feeds, spec, landscape, offline }: CydFacePreviewProps) {
  const { w, h } = panelSize(landscape);
  const n = Math.min(feeds.length, 8);
  const unlit = unlitColor(spec);
  return (
    <svg aria-hidden width={w} height={h} viewBox={`0 0 ${w} ${h}`}
      style={{ position: "absolute", inset: 0, pointerEvents: "none" }}
      fontFamily="Arial, sans-serif" fontSize={12}>
      {feeds.slice(0, n).map((feed, i) => {
        const g = filamentBayLayout(landscape, n, i);
        const f = rosterFeedIn(feed);
        const leadIndex = dialWindow(f.w);
        const lead = f.w[leadIndex];
        const muted = cydFaceMuted(feed, offline);
        const on = lead ? cydFaceLevelInk(spec, feed.w[leadIndex].lv, muted) : spec.dim;
        const code = muted ? spec.dim : spec.accent;
        const digits = digitLayout(lead?.pct, g.digitH);
        const metrics = digitMetrics(g.digitH);
        const start = g.x + Math.trunc((g.frameW - digits.suffixX - (lead ? 10 : 0)) / 2);
        const trim = g.lamps * (g.lampW + 2) - 2;
        const barX = g.x + Math.trunc((g.frameW - trim) / 2);
        const lit = lead ? litCount(lead.pct, g.lamps) : 0;
        const state = feedStateWord(f);
        const detail = lead?.disp || f.pd || (lead && lead.resetMin >= 0 ? durShort(lead.resetMin) : "");
        const eta = lead ? cydFaceEta(feed) : "";
        const captions = [
          ...(!lead && f.w.length ? [{ value: "idle", color: spec.dim }] : []),
          ...(state ? [{ value: state, color: spec.dim }] : []),
          ...(eta ? [{ value: etaFit(eta, g.frameW, (s) => tftWidth(s, 2)), color: cydFaceEtaInk(spec, feed, offline) }] : []),
          ...f.w.flatMap((win, j) => j === leadIndex ? [] : [{
            value: `${win.k} ${win.idle ? "idle" : `${win.pct}%`}`,
            color: win.idle ? spec.dim : code,
            bar: win.idle ? undefined : { pct: win.pct, on: cydFaceLevelInk(spec, feed.w[j].lv, muted) },
          }]),
          ...(lead ? [{ value: detail ? `${lead.k} ${detail}` : lead.k, color: code }] : []),
        ];
        return (
          <g key={feed.id}>
            <rect x={g.cell.x} y={g.cell.y} width={g.cell.w} height={g.cell.h} fill={spec.panel} />
            <Label x={g.x} y={g.nameY} width={g.frameW} color={cydFaceTextInk(spec, offline)} value={f.name} />
            <rect x={g.x} y={g.digitY - 1} width={g.frameW} height={g.digitH + 2} fill={offline ? spec.dim : spec.line} />
            <rect x={g.x + 1} y={g.digitY} width={g.frameW - 2} height={g.digitH} fill={spec.bg} />
            {lead && lead.pct > 999 ? (
              <Label x={g.x + 3} y={g.digitY + (g.digitH - 16) / 2} width={g.frameW - 6}
                color={on} value={`${lead.pct}%`} />
            ) : (
              <>
                {digits.cells.map((digit, j) => (
                  <g key={j} transform={`translate(${start + digit.x} ${g.digitY})`}>
                    {metrics.segments.map((r, s) => (
                      <rect key={s} x={r.x} y={r.y} width={r.w} height={r.h} fill={digit.mask & (1 << s) ? on : unlit} />
                    ))}
                  </g>
                ))}
                {lead && <Label x={start + digits.suffixX} y={g.digitY + g.digitH - 16} width={10} color={on} value="%" />}
              </>
            )}
            {Array.from({ length: g.lamps }, (_, j) => (
              <rect key={j} x={barX + j * (g.lampW + 2)} y={g.barY} width={g.lampW} height={n < 7 ? 3 : 2} fill={j < lit ? on : unlit} />
            ))}
            {lead && n < 7 && ([["wa", spec.warn], ["ca", spec.crit]] as const).map(([key, color]) => (
              <rect key={key} x={barX + Math.trunc((trim - 1) * cydFaceClampPct(feed[key] ?? (key === "wa" ? 70 : 90)) / 100)}
                y={g.barY + 3} width={1} height={1} fill={muted ? spec.dim : color} />
            ))}
            {captions.slice(0, g.rows).map((caption, j) => {
              const y = g.captionY + 16 * j;
              const bar = "bar" in caption ? caption.bar : undefined;
              return (
                <Fragment key={j}>
                  <Label x={g.x} y={y} width={g.frameW} color={caption.color} value={caption.value} />
                  {bar && n < 7 && tftWidth(caption.value, 2) + 26 <= g.frameW &&
                    Array.from({ length: 4 }, (_, k) => (
                      <rect key={k} x={g.x + g.frameW - 23 + 6 * k} y={y + 7} width={5} height={3}
                        fill={k < litCount(bar.pct, 4) ? bar.on : unlit} />
                    ))}
                </Fragment>
              );
            })}
          </g>
        );
      })}
    </svg>
  );
}

