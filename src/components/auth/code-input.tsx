"use client";

import { Fragment, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { Field } from "@/components/ui/field";
import { hasImpossibleCodeChar, readSetupCode, SETUP_CODE_LENGTH } from "@/lib/setup-code";
import { cn } from "@/lib/utils";

export type CodeInputProps = {
  value: string;
  onValueChange: (code: string) => void;
  error?: string | null;
  inputRef: RefObject<HTMLInputElement | null>;
};

/**
 * ABCD-EFGH in eight cells. Underneath is one ordinary text field, so paste,
 * undo, on-screen keyboards and screen readers work as they do anywhere; the
 * cells only draw its text and where the next character goes.
 */
export function CodeInput({ value, onValueChange, error, inputRef }: CodeInputProps) {
  const [focused, setFocused] = useState(false);
  const [caret, setCaret] = useState(0);
  const [impossible, setImpossible] = useState(false);
  const row = useRef<HTMLDivElement>(null);
  /** Where the caret belongs once the cleaned text is in the field. */
  const next = useRef<number | null>(null);

  useLayoutEffect(() => {
    if (next.current === null) return;
    inputRef.current?.setSelectionRange(next.current, next.current);
    next.current = null;
  }, [value, caret, inputRef]);

  return (
    <Field
      label="Setup code"
      error={error}
      hint={impossible ? "Codes never contain 0, O, 1, I or L, so that character was left out." : "Capitals and the dash do not matter. You can paste it."}
    >
      {(control) => (
        <div ref={row} className="relative">
          <div aria-hidden="true" className="flex items-center gap-1 sm:gap-1.5">
            {Array.from({ length: SETUP_CODE_LENGTH }, (_, i) => {
              const here = focused && i === Math.min(caret, SETUP_CODE_LENGTH - 1);
              return (
                <Fragment key={i}>
                  {i === SETUP_CODE_LENGTH / 2 && <span className="h-0.5 w-2 shrink-0 bg-dim sm:w-3" />}
                  <span
                    data-cell
                    className={cn(
                      "t-num grid h-14 min-w-0 flex-1 place-items-center rounded-sm border bg-well text-2xl text-text",
                      error ? "border-crit" : "border-edge",
                      here && "border-focus outline-2 outline-focus",
                    )}
                  >
                    {value[i] ?? ""}
                  </span>
                </Fragment>
              );
            })}
          </div>
          <input
            {...control}
            ref={inputRef}
            name="setup-code"
            value={value}
            autoComplete="one-time-code"
            autoCapitalize="characters"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="next"
            className="absolute inset-0 size-full cursor-text bg-transparent text-base text-transparent caret-transparent outline-none selection:bg-transparent selection:text-transparent focus-visible:outline-none"
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            onSelect={(event) => setCaret(event.currentTarget.selectionStart ?? 0)}
            onPointerUp={(event) => {
              // The field's own letters are not under the cells, so place the caret by cell.
              const cells = [...(row.current?.querySelectorAll("[data-cell]") ?? [])];
              const over = cells.findIndex((cell) => event.clientX < cell.getBoundingClientRect().right);
              const at = Math.min(over < 0 ? value.length : over, value.length);
              event.currentTarget.setSelectionRange(at, Math.min(at + 1, value.length));
            }}
            onChange={(event) => {
              const { value: typed, selectionStart } = event.target;
              const code = readSetupCode(typed);
              const before = readSetupCode(typed.slice(0, selectionStart ?? typed.length)).length;
              next.current = Math.min(before, code.length);
              setCaret(next.current);
              setImpossible(hasImpossibleCodeChar(typed));
              onValueChange(code);
            }}
          />
        </div>
      )}
    </Field>
  );
}
