"use client";

import { useId, useState, type ComponentProps, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Icon, type IconName } from "./icon";
import { InfoTip } from "./popover";

export type FieldProps = {
  label: ReactNode;
  /** Says what the value does or how to write it. */
  hint?: ReactNode;
  /** Replaces the hint and marks the control invalid. Say what to do about it. */
  error?: ReactNode;
  /** Explains the term behind an info button next to the label. */
  info?: ReactNode;
  /** Keep the label for screen readers only. */
  hideLabel?: boolean;
  /** Class for the whole field (label, control and hint). */
  fieldClassName?: string;
};
type ControlIds = { id: string; "aria-describedby"?: string; "aria-invalid"?: true };

/** Label, hint and error around any control. Input, Select and friends already include it. */
export function Field({ label, hint, error, info, hideLabel, fieldClassName, id: given, children }: FieldProps & { id?: string; children: (control: ControlIds) => ReactNode }) {
  const auto = useId();
  const id = given ?? auto;
  const noteId = `${id}-note`;
  const note = error || hint;
  return (
    <div className={cn("flex min-w-0 flex-col gap-1.5", fieldClassName)}>
      <div className={hideLabel ? "sr-only" : "flex items-center gap-1.5"}>
        <label htmlFor={id} className="text-sm font-medium text-text">
          {label}
        </label>
        {info && <InfoTip label={typeof label === "string" ? `About ${label.toLowerCase()}` : "More about this"}>{info}</InfoTip>}
      </div>
      {children({ id, "aria-describedby": note ? noteId : undefined, "aria-invalid": error ? true : undefined })}
      {note && (
        <p id={noteId} role={error ? "alert" : undefined} className={cn("flex gap-1.5 text-[0.8125rem] leading-snug", error ? "text-crit" : "text-dim")}>
          {error && <Icon name="crit" size={16} className="mt-px" />}
          <span>{note}</span>
        </p>
      )}
    </div>
  );
}

/* 16px text on phones: iOS zooms the page when a smaller field takes focus. */
const CONTROL =
  "h-10 w-full min-w-0 rounded-sm border border-edge bg-well px-3 text-base text-text placeholder:text-dim sm:text-sm " +
  "focus-visible:border-focus focus-visible:outline-2 focus-visible:outline-offset-0 " +
  "disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-crit";

type Shared = Omit<FieldProps, "label"> & { label: ReactNode };

export type InputProps = Omit<ComponentProps<"input">, "size"> &
  Shared & {
    onValueChange?: (value: string) => void;
    /** Readout font, for keys, codes and numbers. */
    mono?: boolean;
    /** A unit shown inside the right edge, such as "%". */
    suffix?: ReactNode;
    /** Shown inside the left edge, for search fields. */
    icon?: IconName;
  };

export function Input({ label, hint, error, info, hideLabel, fieldClassName, id, onValueChange, onChange, mono, suffix, icon, className, ...rest }: InputProps) {
  return (
    <Field {...{ label, hint, error, info, hideLabel, fieldClassName, id }}>
      {(control) => (
        <div className="relative">
          {icon && <Icon name={icon} size={18} className="pointer-events-none absolute top-[11px] left-3 text-dim" />}
          <input
            {...control}
            className={cn(CONTROL, mono && "t-num", icon && "pl-10", suffix && "pr-12", className)}
            onChange={(event) => {
              onChange?.(event);
              onValueChange?.(event.target.value);
            }}
            {...rest}
          />
          {suffix && <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm text-dim">{suffix}</span>}
        </div>
      )}
    </Field>
  );
}

/** Set `autoComplete` to "current-password" or "new-password"; use "off" for API keys. */
export function PasswordInput({ label, hint, error, info, hideLabel, fieldClassName, id, onValueChange, onChange, className, disabled, ...rest }: Omit<InputProps, "type" | "suffix" | "mono" | "icon">) {
  const [shown, setShown] = useState(false);
  return (
    <Field {...{ label, hint, error, info, hideLabel, fieldClassName, id }}>
      {(control) => (
        <div className="relative">
          <input
            {...control}
            type={shown ? "text" : "password"}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            disabled={disabled}
            // Hidden characters use the body face: the readout face draws them as specks.
            className={cn(CONTROL, "pr-11", shown && "t-num", className)}
            onChange={(event) => {
              onChange?.(event);
              onValueChange?.(event.target.value);
            }}
            {...rest}
          />
          <button
            type="button"
            aria-label="Show what you typed"
            aria-pressed={shown}
            disabled={disabled}
            onClick={() => setShown((v) => !v)}
            className="absolute inset-y-0 right-0 grid w-10 cursor-pointer place-items-center rounded-sm text-dim hover:text-text focus-visible:-outline-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Icon name={shown ? "eye-off" : "eye"} size={18} />
          </button>
        </div>
      )}
    </Field>
  );
}

export type SelectOption = { value: string; label: string; disabled?: boolean };
export type SelectProps = Omit<ComponentProps<"select">, "size" | "multiple"> &
  Shared & {
    /** Options, or groups of them. Pass <option> children instead if you prefer. */
    options?: readonly (SelectOption | { label: string; options: readonly SelectOption[] })[];
    onValueChange?: (value: string) => void;
  };

export function Select({ label, hint, error, info, hideLabel, fieldClassName, id, options, onValueChange, onChange, className, children, ...rest }: SelectProps) {
  const option = (o: SelectOption) => (
    <option key={o.value} value={o.value} disabled={o.disabled} className="bg-raised text-text">
      {o.label}
    </option>
  );
  return (
    <Field {...{ label, hint, error, info, hideLabel, fieldClassName, id }}>
      {(control) => (
        <div className="relative">
          <select
            {...control}
            className={cn(CONTROL, "cursor-pointer appearance-none truncate pr-9", className)}
            onChange={(event) => {
              onChange?.(event);
              onValueChange?.(event.target.value);
            }}
            {...rest}
          >
            {options?.map((o) =>
              "options" in o ? (
                <optgroup key={o.label} label={o.label} className="bg-raised text-text">
                  {o.options.map(option)}
                </optgroup>
              ) : (
                option(o)
              ),
            )}
            {children}
          </select>
          <Icon name="chevron-down" size={16} className="pointer-events-none absolute top-3 right-3 text-dim" />
        </div>
      )}
    </Field>
  );
}

const HEX = /^#?([0-9a-f]{6}|[0-9a-f]{3})$/i;
function fullHex(text: string): string | null {
  const m = HEX.exec(text.trim());
  if (!m) return null;
  const h = m[1].toLowerCase();
  return `#${h.length === 3 ? [...h].map((c) => c + c).join("") : h}`;
}

export type ColorInputProps = Shared & {
  /** `#rrggbb`. */
  value: string;
  /** Called with a complete `#rrggbb` only, never with a half-typed one. */
  onValueChange: (value: string) => void;
  disabled?: boolean;
  id?: string;
};

export function ColorInput({ label, hint, error, value, onValueChange, disabled, ...field }: ColorInputProps) {
  const [draft, setDraft] = useState<string | null>(null);
  const bad = draft !== null && fullHex(draft) === null;
  const name = typeof label === "string" ? label : "Colour";
  return (
    <Field label={label} hint={hint} error={error ?? (bad ? "Use six digits, such as #36ff9a." : undefined)} {...field}>
      {(control) => (
        <div className="flex gap-2">
          <input
            type="color"
            aria-label={`${name}: pick a colour`}
            value={value}
            disabled={disabled}
            onChange={(event) => {
              setDraft(null);
              onValueChange(event.target.value);
            }}
            className="h-10 w-12 shrink-0 cursor-pointer rounded-sm border border-edge bg-well p-1 disabled:cursor-not-allowed disabled:opacity-50 [&::-moz-color-swatch]:rounded-[3px] [&::-moz-color-swatch]:border-0 [&::-webkit-color-swatch]:rounded-[3px] [&::-webkit-color-swatch]:border-0 [&::-webkit-color-swatch-wrapper]:p-0"
          />
          <input
            {...control}
            value={draft ?? value}
            disabled={disabled}
            maxLength={7}
            spellCheck={false}
            autoCapitalize="none"
            autoComplete="off"
            className={cn(CONTROL, "t-num")}
            onChange={(event) => {
              const next = event.target.value;
              setDraft(next);
              // Three digits may be the start of six, so those wait for blur.
              const hex = fullHex(next);
              if (hex && next.replace("#", "").trim().length === 6) onValueChange(hex);
            }}
            onBlur={() => {
              const hex = draft === null ? null : fullHex(draft);
              if (hex && hex !== value) onValueChange(hex);
              setDraft(null);
            }}
          />
        </div>
      )}
    </Field>
  );
}
