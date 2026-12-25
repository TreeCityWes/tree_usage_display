import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Icon, type IconName } from "./icon";

export type StatusState = "ok" | "warn" | "crit" | "stale" | "off";
export type Tone = "neutral" | "accent" | "ok" | "warn" | "crit";

const TONE: Record<Tone, string> = {
  neutral: "bg-well text-dim border-line",
  accent: "bg-soft-accent text-accent border-accent/40",
  ok: "bg-soft-ok text-ok border-ok/40",
  warn: "bg-soft-warn text-warn border-warn/50",
  crit: "bg-soft-crit text-crit border-crit/50",
};
const CHIP = "inline-flex h-6 shrink-0 items-center gap-1 rounded-[4px] border px-1.5 text-xs font-semibold whitespace-nowrap";

/** A small tag: a plan name, a count, "New". For health use StatusPill. */
export function Badge({ tone = "neutral", icon, className, children }: { tone?: Tone; icon?: IconName; className?: string; children: ReactNode }) {
  return (
    <span className={cn(CHIP, TONE[tone], className)}>
      {icon && <Icon name={icon} size={14} />}
      {children}
    </span>
  );
}

const STATUS: Record<StatusState, { icon: IconName; tone: Tone; label: string }> = {
  ok: { icon: "ok", tone: "ok", label: "OK" },
  warn: { icon: "warn", tone: "warn", label: "High" },
  crit: { icon: "crit", tone: "crit", label: "Critical" },
  stale: { icon: "stale", tone: "neutral", label: "Out of date" },
  off: { icon: "off", tone: "neutral", label: "Off" },
};

/** Each state has its own shape as well as its colour. Children replace the default word. */
export function StatusPill({ state, className, children }: { state: StatusState; className?: string; children?: ReactNode }) {
  const s = STATUS[state];
  return (
    <span className={cn(CHIP, TONE[s.tone], state === "stale" && "border-dashed border-edge", className)}>
      <Icon name={s.icon} size={14} />
      {children ?? s.label}
    </span>
  );
}

/** Just the shape, for tight rows. Always announces its label. */
export function StatusIcon({ state, label, size = 16, className }: { state: StatusState; label?: string; size?: number; className?: string }) {
  const s = STATUS[state];
  const colour = { ok: "text-ok", warn: "text-warn", crit: "text-crit", neutral: "text-dim", accent: "text-accent" }[s.tone];
  return <Icon name={s.icon} size={size} title={label ?? s.label} className={cn(colour, className)} />;
}

export type ConnectionState = "live" | "silent" | "connecting" | "down";
const LINK: Record<ConnectionState, { icon: IconName; label: string; className: string }> = {
  live: { icon: "link", label: "Live", className: "text-ok" },
  /** The server answers, but none of its feeds has a fresh reading. */
  silent: { icon: "link", label: "Connected", className: "text-dim" },
  connecting: { icon: "refresh", label: "Connecting", className: "text-dim" },
  down: { icon: "unlink", label: "Not connected", className: "text-crit" },
};

/** The header's status slot: is this page getting readings, and how old are they. Only a change of state is announced, not the passing minutes. */
export function ConnectionStatus({ state, detail }: { state: ConnectionState; detail?: ReactNode }) {
  const s = LINK[state];
  return (
    <span className="inline-flex items-center gap-1.5 text-xs whitespace-nowrap">
      <Icon name={s.icon} size={16} className={s.className} />
      <span role="status" className={cn("font-semibold", s.className)}>{s.label}</span>
      {detail && <span className="hidden text-dim sm:inline">{detail}</span>}
    </span>
  );
}
