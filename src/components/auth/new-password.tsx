"use client";

import type { RefObject } from "react";
import { PasswordInput } from "@/components/ui/field";
import { passwordStrength, type Strength } from "@/lib/password-strength";
import { cn } from "@/lib/utils";

export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 256;

export type NewPasswordError = { field: "next" | "confirm"; message: string } | null;

/** What is wrong with a new password and its repeat, or null. */
export function newPasswordError(next: string, confirm: string): NewPasswordError {
  if (next.length < PASSWORD_MIN) return { field: "next", message: `Use at least ${PASSWORD_MIN} characters.` };
  if (next.length > PASSWORD_MAX) return { field: "next", message: `Use at most ${PASSWORD_MAX} characters.` };
  if (next !== confirm) return { field: "confirm", message: "This does not match the new password." };
  return null;
}

function StrengthHint({ strength, empty }: { strength: Strength; empty: boolean }) {
  return (
    <span className="flex flex-col gap-1.5 pt-0.5">
      <span aria-hidden="true" className="flex gap-1">
        {[1, 2, 3, 4].map((n) => (
          <span key={n} className={cn("h-1.5 w-10 rounded-[2px] border", n <= strength.level ? "border-primary bg-primary" : "border-edge")} />
        ))}
      </span>
      <span>
        {!empty && <strong className="font-semibold text-text">{strength.label}. </strong>}
        {strength.advice}
      </span>
    </span>
  );
}

export type NewPasswordFieldsProps = {
  next: string;
  confirm: string;
  onNext: (value: string) => void;
  onConfirm: (value: string) => void;
  error: NewPasswordError;
  nextRef?: RefObject<HTMLInputElement | null>;
  confirmRef?: RefObject<HTMLInputElement | null>;
  caps?: boolean;
};

/** New password with a strength hint, and its repeat. */
export function NewPasswordFields({ next, confirm, onNext, onConfirm, error, nextRef, confirmRef, caps }: NewPasswordFieldsProps) {
  const matches = confirm.length > 0 && confirm === next;
  return (
    <>
      <PasswordInput
        ref={nextRef}
        label="New password"
        name="new-password"
        autoComplete="new-password"
        value={next}
        onValueChange={onNext}
        error={error?.field === "next" ? error.message : undefined}
        hint={<StrengthHint strength={passwordStrength(next, PASSWORD_MIN)} empty={!next} />}
      />
      <PasswordInput
        ref={confirmRef}
        label="New password again"
        name="confirm-password"
        autoComplete="new-password"
        value={confirm}
        onValueChange={onConfirm}
        error={error?.field === "confirm" ? error.message : undefined}
        hint={caps ? "Caps Lock is on." : matches ? "Both match." : undefined}
      />
    </>
  );
}
