"use client";

import { clamp } from "@/lib/quotas";
import { LEVEL_COLOR, phosphor } from "@/lib/theme";
import type { AlertLevel, DevicePayload } from "@/lib/types";
import { cn } from "@/lib/utils";

function Gauge({
  label,
  used,
  limit,
  pct,
  level,
  color,
}: {
  label: string;
  used: number;
  limit: number;
  pct: number;
  level: AlertLevel;
  color: string;
}) {
  const r = 28;
  const c = 2 * Math.PI * r;
  const clamped = clamp(pct, 0, 100);
  const dash = (clamped / 100) * c;
  const stroke = LEVEL_COLOR[level];

  return (
    <div className="flex w-[96px] flex-col items-center">
      <div className="relative h-[72px] w-[72px]">
        <svg viewBox="0 0 72 72" className="h-full w-full -rotate-90">
          <circle cx="36" cy="36" r={r} fill="none" stroke={phosphor.panel} strokeWidth="6" />
          <circle
            cx="36"
            cy="36"
            r={r}
            fill="none"
            stroke={stroke}
            strokeWidth="6"
            strokeLinecap="square"
            strokeDasharray={`${dash} ${c}`}
            style={{ filter: `drop-shadow(0 0 4px ${stroke})` }}
          />
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <span className="text-[9px] leading-none tracking-widest" style={{ color }}>
            {label}
          </span>
          <span className="mt-0.5 font-[family-name:var(--font-share)] text-[15px] leading-none" style={{ color: stroke }}>
            {Math.round(clamped)}
          </span>
        </div>
      </div>
      <div className="mt-0.5 font-[family-name:var(--font-share)] text-[9px] tracking-wide" style={{ color: phosphor.dim }}>
        {Math.round(used)}/{limit}
      </div>
    </div>
  );
}

function StripCell({
  name,
  pct,
  level,
  active,
}: {
  name: string;
  pct: number;
  level: AlertLevel;
  active?: boolean;
}) {
  const fill = clamp(pct, 0, 100);
  const color = LEVEL_COLOR[level];
  return (
    <div
      className={cn("flex h-[52px] w-[92px] flex-col justify-center px-1.5")}
      style={active ? { background: phosphor.panel } : undefined}
    >
      <div className="flex items-center justify-between">
        <span className="font-[family-name:var(--font-chakra)] text-[10px] tracking-wider" style={{ color: phosphor.text }}>
          {name}
        </span>
        <span className="font-[family-name:var(--font-share)] text-[10px]" style={{ color }}>
          {Math.round(fill)}%
        </span>
      </div>
      <div className="mt-1 h-[6px] w-full" style={{ background: phosphor.panel }}>
        <div className="h-full" style={{ width: `${fill}%`, background: color }} />
      </div>
    </div>
  );
}

export function LcdScreen({
  payload,
  status,
  sweepKey,
}: {
  payload: DevicePayload | null;
  status: "loading" | "live" | "error";
  sweepKey: number;
}) {
  const hero = payload?.h ?? null;
  const accent = hero?.c ?? phosphor.glow;

  return (
    <div
      role="img"
      aria-label={`LCD preview${hero ? `: ${hero.n}` : ""} — ${
        status === "live" ? "link up" : status === "error" ? "link down" : "syncing"
      }`}
      className="relative h-[240px] w-[320px] overflow-hidden"
      style={{
        background: phosphor.bg,
        color: phosphor.glow,
        boxShadow: `inset 0 0 40px ${phosphor.bloom}`,
        fontFamily: "var(--font-share)",
      }}
    >
      <div
        key={sweepKey}
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 z-20 h-8 animate-[lcd-sweep_700ms_ease-out]"
        style={{
          background: `linear-gradient(180deg, ${phosphor.sweep}, rgba(255,210,122,0))`,
        }}
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-30 opacity-35 mix-blend-overlay"
        style={{
          backgroundImage:
            "repeating-linear-gradient(to bottom, rgba(0,0,0,0.4) 0px, rgba(0,0,0,0.4) 1px, transparent 1px, transparent 3px)",
        }}
      />

      <header className="flex h-[22px] items-center justify-between px-2 text-[10px] tracking-[0.18em]">
        <span className="font-[family-name:var(--font-chakra)]" style={{ color: phosphor.glow }}>
          LIMITRIG
        </span>
        <span style={{ color: phosphor.text }}>{payload?.t ?? "--:--:--"}</span>
        <span
          style={{
            color:
              status === "live" ? phosphor.ok : status === "error" ? phosphor.crit : phosphor.warn,
          }}
        >
          {status === "live" ? "LINK" : status === "error" ? "DOWN" : "SYNC"}
        </span>
      </header>
      <div className="h-px" style={{ background: phosphor.line }} />

      {status === "error" ? (
        <div className="flex h-[178px] flex-col items-center justify-center px-6 text-center">
          <div className="font-[family-name:var(--font-chakra)] text-[18px] tracking-[0.3em]" style={{ color: phosphor.crit }}>
            LINK DOWN
          </div>
          <p className="mt-3 text-[11px] leading-4" style={{ color: phosphor.dim }}>
            No snapshot from /api/device. Check the companion server, then wait for the next poll.
          </p>
        </div>
      ) : !hero ? (
        <div className="flex h-[178px] flex-col items-center justify-center px-6 text-center">
          <div className="font-[family-name:var(--font-chakra)] text-[16px] tracking-[0.28em]" style={{ color: phosphor.warn }}>
            NO FEEDS
          </div>
          <p className="mt-3 text-[11px] leading-4" style={{ color: phosphor.dim }}>
            Add a subscription in the bench panel. The bezel stays dark until a quota exists.
          </p>
        </div>
      ) : (
        <>
          <div className="flex h-[28px] items-end justify-between px-2">
            <div>
              <div className="font-[family-name:var(--font-chakra)] text-[13px] leading-none tracking-[0.2em]" style={{ color: accent }}>
                {hero.n}
              </div>
              <div className="mt-0.5 text-[9px] tracking-widest" style={{ color: phosphor.dim }}>
                {hero.u.toUpperCase()} · H/D/W CAP
              </div>
            </div>
            <div className="text-right text-[9px] tracking-widest" style={{ color: phosphor.dim }}>
              {payload?.auto ? "AUTO WORST" : "LOCKED"}
            </div>
          </div>

          <div className="mt-1 flex justify-center">
            {hero.w.map((w) => (
              <Gauge
                key={w.k}
                label={w.k}
                used={w.u}
                limit={w.l}
                pct={w.p}
                level={w.lv}
                color={accent}
              />
            ))}
          </div>
        </>
      )}

      <div className="absolute right-0 bottom-[22px] left-0 flex" style={{ borderTop: `1px solid ${phosphor.line}` }}>
        {(payload?.s ?? []).length === 0 && hero ? (
          <div className="flex h-[52px] w-full items-center px-2 text-[10px]" style={{ color: phosphor.dim }}>
            SINGLE FEED · HERO ONLY
          </div>
        ) : (
          (payload?.s ?? []).map((s) => (
            <StripCell key={s.id} name={s.n} pct={s.p} level={s.lv} />
          ))
        )}
      </div>

      <footer
        className="absolute right-0 bottom-0 left-0 flex h-[22px] items-center justify-between px-2 text-[9px] tracking-[0.16em]"
        style={{ borderTop: `1px solid ${phosphor.line}`, color: phosphor.dim }}
      >
        <span>POLL {Math.round((payload?.i ?? 8000) / 1000)}S</span>
        <span>{(payload?.s?.length ?? 0) + (hero ? 1 : 0)} FEEDS</span>
        <span style={{ color: (payload?.a ?? 0) > 0 ? phosphor.warn : phosphor.dim }}>
          {(payload?.a ?? 0) > 0 ? `ALERT ${payload?.a}` : "NOMINAL"}
        </span>
      </footer>
    </div>
  );
}
