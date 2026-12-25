"use client";

import { useId, type ReactNode } from "react";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";

export type ChoiceCard<T extends string> = { value: T; title: string; note?: ReactNode; art?: ReactNode };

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
