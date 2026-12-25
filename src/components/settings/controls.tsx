import type { CollectorProviderStatus } from "@/lib/types";
import { phosphor } from "@/lib/theme";

export const panelStyle = {
  background: phosphor.panel,
  border: `1px solid ${phosphor.line}`,
} as const;

export const wellStyle = {
  background: phosphor.well,
  border: `1px solid ${phosphor.line}`,
} as const;

export function Field({
  label,
  value,
  onChange,
  onBlur,
  type = "text",
  maxLength,
  placeholder,
}: {
  label: string;
  value: string;
  onChange: (next: string) => void;
  onBlur?: () => void;
  type?: string;
  maxLength?: number;
  placeholder?: string;
}) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-[11px] tracking-[0.16em]" style={{ color: phosphor.dim }}>
        {label}
      </span>
      <input
        type={type}
        value={value}
        maxLength={maxLength}
        placeholder={placeholder}
        onBlur={onBlur}
        onChange={(event) => onChange(event.target.value)}
        className="h-8 rounded-sm px-2 text-[13px] outline-none focus:ring-1"
        style={{ background: phosphor.well, border: `1px solid ${phosphor.line}`, color: phosphor.text }}
      />
    </label>
  );
}

export function Action({
  children,
  onClick,
  disabled,
  tone = "default",
}: {
  children: React.ReactNode;
  onClick: () => void;
  disabled?: boolean;
  tone?: "default" | "quiet" | "danger";
}) {
  const color =
    tone === "quiet" ? phosphor.dim : tone === "danger" ? phosphor.crit : phosphor.glow;
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="h-10 shrink-0 rounded-sm px-3 text-[11px] tracking-[0.14em] transition-opacity focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--ring)] disabled:opacity-40"
      style={{ background: "transparent", border: `1px solid ${color}44`, color }}
    >
      {children}
    </button>
  );
}

export function Toggle({
  checked,
  onChange,
  label,
  accent = phosphor.glow,
  disabled,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  accent?: string;
  disabled?: boolean;
}) {
  return (
    <label className="flex items-center gap-2 text-[11px] tracking-[0.16em]" style={{ color: phosphor.dim }}>
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
        style={{ accentColor: accent }}
      />
      {label}
    </label>
  );
}

export function collectorStateColor(state: CollectorProviderStatus["state"]) {
  if (state === "ok") return phosphor.glow;
  if (state === "error") return phosphor.crit;
  return phosphor.dim;
}
