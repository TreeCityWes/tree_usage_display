"use client";

import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import styles from "./auth.module.css";

/** Password managers file a password under a user name. There is one account, so this supplies it, out of sight. */
export function AccountName() {
  return (
    <input type="text" name="username" autoComplete="username" value="admin" readOnly tabIndex={-1} aria-hidden="true" className="sr-only" />
  );
}

/** Focus the first field where that does not throw up an on-screen keyboard. */
export const hasKeyboard = () => window.matchMedia("(hover: hover) and (pointer: fine)").matches;

export function Heading({ children, note }: { children: ReactNode; note?: ReactNode }) {
  return (
    <div className="mb-4">
      <h1 className="font-heading text-3xl leading-tight font-semibold text-balance text-text">{children}</h1>
      {note && <p className="mt-1.5 text-sm text-pretty text-dim">{note}</p>}
    </div>
  );
}

/** Fades in when it first appears; give it a `key` to replay. */
export function Arrive({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cn(styles.arrive, className)}>{children}</div>;
}
