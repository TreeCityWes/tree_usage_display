"use client";

import { useId } from "react";
import { Icon } from "@/components/ui/icon";
import type { CollectorProviderStatus } from "@/lib/types";
import { phosphor } from "@/lib/theme";
import { cn } from "@/lib/utils";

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

export type ChoiceCard<T extends string> = { value: T; title: string; note?: React.ReactNode; art?: React.ReactNode };

/** A choice that needs a picture or a sentence each. Native radios, so arrow keys work. */
export function ChoiceCards<T extends string>({
  label,
  hideLabel,
  options,
  value,
  onValueChange,
  className,
}: {
  label: string;
  hideLabel?: boolean;
  options: readonly ChoiceCard<T>[];
  value: T;
  onValueChange: (value: T) => void;
  /** Grid columns, such as "sm:grid-cols-2". */
  className?: string;
}) {
  const id = useId();
  return (
    <div role="radiogroup" aria-labelledby={id} className="min-w-0">
      <p id={id} className={hideLabel ? "sr-only" : "mb-1.5 text-sm font-medium text-text"}>
        {label}
      </p>
      <div className={cn("grid gap-3", className)}>
        {options.map((option) => {
          const on = option.value === value;
          return (
            <label
              key={option.value}
              className={cn(
                "relative flex min-w-0 cursor-pointer gap-3 rounded-md border p-3 transition-colors has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-focus",
                on ? "border-primary bg-soft-ok" : "border-edge bg-well hover:bg-raised",
              )}
            >
              <input
                type="radio"
                name={id}
                value={option.value}
                checked={on}
                onChange={() => onValueChange(option.value)}
                className="absolute size-px opacity-0"
              />
              {option.art}
              <span className="min-w-0 flex-1">
                <span className="flex items-center justify-between gap-2 text-sm font-semibold text-text">
                  {option.title}
                  {on && <Icon name="check" size={18} className="text-ok" />}
                </span>
                {option.note && <span className="mt-0.5 block text-[0.8125rem] leading-snug text-dim">{option.note}</span>}
              </span>
            </label>
          );
        })}
      </div>
    </div>
  );
}
