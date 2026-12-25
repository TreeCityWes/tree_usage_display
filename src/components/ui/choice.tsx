"use client";

import { useId, useRef, type ComponentProps, type KeyboardEvent, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Field, type FieldProps } from "./field";
import { Icon, type IconName } from "./icon";

export type SwitchProps = {
  label: ReactNode;
  hint?: ReactNode;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  disabled?: boolean;
  /** Label for screen readers only, for dense rows. */
  hideLabel?: boolean;
  className?: string;
};

/** Takes effect at once. For a choice that waits for Save, use a Segmented or Select. */
export function Switch({ label, hint, checked, onCheckedChange, disabled, hideLabel, className }: SwitchProps) {
  const id = useId();
  return (
    <div className={cn("flex min-h-10 items-center justify-between gap-4", className)}>
      <div className={hideLabel ? "sr-only" : "min-w-0"}>
        <label htmlFor={id} className={cn("text-sm font-medium text-text", !disabled && "cursor-pointer")}>
          {label}
        </label>
        {hint && (
          <p id={`${id}-note`} className="text-[0.8125rem] leading-snug text-dim">
            {hint}
          </p>
        )}
      </div>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        aria-describedby={hint ? `${id}-note` : undefined}
        disabled={disabled}
        onClick={() => onCheckedChange(!checked)}
        className={cn(
          "hit-40 h-6 w-11 shrink-0 cursor-pointer rounded-full border transition-colors disabled:cursor-not-allowed disabled:opacity-50",
          checked ? "border-primary bg-primary text-on-primary" : "border-edge bg-well text-dim",
        )}
      >
        {/* The mark on the knob says on or off without the colour. */}
        <span className={cn("absolute top-[2px] left-[2px] grid size-[18px] place-items-center rounded-full transition-transform", checked ? "translate-x-5 bg-on-primary text-primary" : "bg-dim text-well")}>
          <Icon name={checked ? "check" : "minus"} size={12} strokeWidth={3} />
        </span>
      </button>
    </div>
  );
}

/** Arrow keys, Home and End across a row of buttons; returns the index to move to, or -1. */
function stepIndex(event: KeyboardEvent, from: number, enabled: readonly boolean[]): number {
  const n = enabled.length;
  const seek = (start: number, dir: 1 | -1) => {
    for (let i = 0; i < n; i += 1) {
      const at = (start + dir * i + n * 2) % n;
      if (enabled[at]) return at;
    }
    return -1;
  };
  if (event.key === "ArrowRight" || event.key === "ArrowDown") return seek(from + 1, 1);
  if (event.key === "ArrowLeft" || event.key === "ArrowUp") return seek(from - 1, -1);
  if (event.key === "Home") return seek(0, 1);
  if (event.key === "End") return seek(n - 1, -1);
  return -1;
}

export type SegmentedOption<T extends string> = { value: T; label: string; icon?: IconName; disabled?: boolean };
export type SegmentedProps<T extends string> = {
  /** Names the group. Visible unless `hideLabel`. */
  label: string;
  hint?: ReactNode;
  options: readonly SegmentedOption<T>[];
  value: T;
  onValueChange: (value: T) => void;
  disabled?: boolean;
  hideLabel?: boolean;
  /** Stretch the options across the full width. */
  block?: boolean;
  className?: string;
};

/** Two to five short options, all visible. More than that: use Select. */
export function Segmented<T extends string>({ label, hint, options, value, onValueChange, disabled, hideLabel, block, className }: SegmentedProps<T>) {
  const id = useId();
  const row = useRef<HTMLDivElement>(null);
  const current = options.findIndex((o) => o.value === value);
  const enabled = options.map((o) => !disabled && !o.disabled);
  return (
    <div className={cn("flex min-w-0 flex-col gap-1.5", className)}>
      <span id={id} className={hideLabel ? "sr-only" : "text-sm font-medium text-text"}>
        {label}
      </span>
      <div
        ref={row}
        role="radiogroup"
        aria-labelledby={id}
        aria-describedby={hint ? `${id}-note` : undefined}
        className={cn("inline-flex max-w-full gap-0.5 rounded-sm border border-edge bg-well p-[3px]", block ? "w-full" : "self-start")}
        onKeyDown={(event) => {
          const next = stepIndex(event, Math.max(0, current), enabled);
          if (next < 0) return;
          event.preventDefault();
          onValueChange(options[next].value);
          row.current?.querySelectorAll<HTMLElement>('[role="radio"]')[next]?.focus();
        }}
      >
        {options.map((o, i) => {
          const active = i === current;
          return (
            <button
              key={o.value}
              type="button"
              role="radio"
              aria-checked={active}
              tabIndex={active || (current < 0 && i === 0) ? 0 : -1}
              disabled={!enabled[i]}
              onClick={() => onValueChange(o.value)}
              className={cn(
                "hit-40 inline-flex h-8 min-w-0 cursor-pointer items-center justify-center gap-1.5 rounded-[4px] px-3 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50",
                block && "flex-1",
                active ? "bg-primary text-on-primary" : "text-dim hover:bg-hover hover:text-text",
              )}
            >
              {o.icon && <Icon name={o.icon} size={16} />}
              <span className="truncate">{o.label}</span>
            </button>
          );
        })}
      </div>
      {hint && (
        <p id={`${id}-note`} className="text-[0.8125rem] leading-snug text-dim">
          {hint}
        </p>
      )}
    </div>
  );
}

export type SliderProps = Omit<ComponentProps<"input">, "type" | "value" | "min" | "max" | "size"> &
  FieldProps & {
    value: number;
    min?: number;
    max?: number;
    onValueChange: (value: number) => void;
    /** Text for the readout and screen readers, such as `(v) => `${v}%``. */
    format?: (value: number) => string;
  };

export function Slider({ label, hint, error, info, hideLabel, fieldClassName, id, value, min = 0, max = 100, step = 1, onValueChange, format = String, className, ...rest }: SliderProps) {
  const fill = max > min ? ((value - min) / (max - min)) * 100 : 0;
  return (
    <Field {...{ label, hint, error, info, hideLabel, fieldClassName, id }}>
      {(control) => (
        <div className="flex items-center gap-3">
          <input
            {...control}
            type="range"
            min={min}
            max={max}
            step={step}
            value={value}
            aria-valuetext={format(value)}
            className={cn("ui-range min-w-0 flex-1", className)}
            // The knob is 14px wide and stops at the ends, so its centre is not quite at `fill`.
            style={{ "--fill": `calc(${fill}% + ${(7 - fill * 0.14).toFixed(2)}px)` } as React.CSSProperties}
            onChange={(event) => onValueChange(Number(event.target.value))}
            {...rest}
          />
          <output htmlFor={control.id} className="t-num min-w-[4ch] text-right text-base text-text">
            {format(value)}
          </output>
        </div>
      )}
    </Field>
  );
}

export type TabItem = { id: string; label: string; icon?: IconName; badge?: ReactNode; content: ReactNode };
export type TabsProps = {
  /** Names the tab list for screen readers. */
  label: string;
  items: readonly TabItem[];
  value: string;
  onValueChange: (id: string) => void;
  className?: string;
};

/** Switches panels inside a page. Only the open panel is mounted. */
export function Tabs({ label, items, value, onValueChange, className }: TabsProps) {
  const id = useId();
  const row = useRef<HTMLDivElement>(null);
  const found = items.findIndex((t) => t.id === value);
  const current = Math.max(0, found);
  const open = items[current];
  return (
    <div className={cn("min-w-0", className)}>
      <div
        ref={row}
        role="tablist"
        aria-label={label}
        className="flex gap-1 overflow-x-auto overflow-y-hidden border-b border-line [scrollbar-width:none]"
        onKeyDown={(event) => {
          const next = stepIndex(event, current, items.map(() => true));
          if (next < 0 || event.key === "ArrowUp" || event.key === "ArrowDown") return;
          event.preventDefault();
          onValueChange(items[next].id);
          row.current?.querySelectorAll<HTMLElement>('[role="tab"]')[next]?.focus();
        }}
      >
        {items.map((t, i) => {
          const active = i === current;
          return (
            <button
              key={t.id}
              id={`${id}-tab-${t.id}`}
              type="button"
              role="tab"
              aria-selected={active}
              aria-controls={active ? `${id}-panel` : undefined}
              tabIndex={active ? 0 : -1}
              onClick={() => onValueChange(t.id)}
              className={cn(
                "inline-flex h-10 shrink-0 cursor-pointer items-center gap-2 border-b-2 px-3 text-sm font-medium transition-colors focus-visible:-outline-offset-2",
                active ? "border-primary text-text" : "border-transparent text-dim hover:text-text",
              )}
            >
              {t.icon && <Icon name={t.icon} size={16} />}
              {t.label}
              {t.badge}
            </button>
          );
        })}
      </div>
      {open && (
        <div id={`${id}-panel`} role="tabpanel" aria-labelledby={`${id}-tab-${open.id}`} tabIndex={0} className="pt-4 focus-visible:outline-offset-4">
          {open.content}
        </div>
      )}
    </div>
  );
}
