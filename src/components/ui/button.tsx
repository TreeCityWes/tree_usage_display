"use client";

import Link from "next/link";
import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Icon, type IconName } from "./icon";

export type ButtonVariant = "primary" | "secondary" | "quiet" | "danger";
export type ButtonSize = "sm" | "md" | "lg";
type Look = { variant?: ButtonVariant; size?: ButtonSize; block?: boolean };

const VARIANT: Record<ButtonVariant, string> = {
  primary: "bg-primary text-on-primary hover:brightness-110",
  secondary: "border border-edge bg-panel text-text hover:bg-raised",
  quiet: "text-dim hover:bg-hover hover:text-text",
  danger: "border border-crit bg-soft-crit text-crit hover:bg-crit hover:text-on-crit",
};
const SIZE: Record<ButtonSize, string> = {
  sm: "h-8 gap-1.5 px-3 text-xs hit-40",
  md: "h-10 gap-2 px-4 text-sm",
  lg: "h-12 gap-2.5 px-5 text-base",
};

/** The button look, for the rare element that is neither Button nor ButtonLink. */
export function buttonClass({ variant = "secondary", size = "md", block }: Look = {}, className?: string) {
  return cn(
    "inline-flex shrink-0 cursor-pointer items-center justify-center rounded-sm font-sans font-semibold whitespace-nowrap select-none",
    "transition-[background-color,color,filter,transform] duration-100 active:translate-y-px",
    "disabled:cursor-not-allowed disabled:opacity-50 aria-disabled:cursor-default",
    SIZE[size],
    VARIANT[variant],
    block && "w-full",
    className,
  );
}

function Spinner({ size }: { size: number }) {
  return (
    <svg viewBox="0 0 20 20" width={size} height={size} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" className="ui-spin shrink-0" aria-hidden="true">
      <path d="M10 2.5a7.5 7.5 0 1 1-7.5 7.5" />
    </svg>
  );
}

export type ButtonProps = ComponentProps<"button"> &
  Look & {
    icon?: IconName;
    iconEnd?: IconName;
    /** Shows a spinner and ignores presses, but keeps focus. Change the label too ("Saving"). */
    busy?: boolean;
  };

export function Button({ variant, size = "md", block, icon, iconEnd, busy, className, children, onClick, type = "button", ...rest }: ButtonProps) {
  const px = size === "sm" ? 16 : 18;
  return (
    <button
      type={type}
      aria-busy={busy || undefined}
      aria-disabled={busy || undefined}
      onClick={(event) => {
        if (busy) event.preventDefault();
        else onClick?.(event);
      }}
      className={buttonClass({ variant, size, block }, className)}
      {...rest}
    >
      {busy ? <Spinner size={px} /> : icon && <Icon name={icon} size={px} />}
      {children}
      {iconEnd && <Icon name={iconEnd} size={px} />}
    </button>
  );
}

export type ButtonLinkProps = ComponentProps<typeof Link> & Look & { icon?: IconName; iconEnd?: IconName };

/** A link that looks like a button. Use it whenever pressing goes somewhere. */
export function ButtonLink({ variant, size = "md", block, icon, iconEnd, className, children, ...rest }: ButtonLinkProps) {
  const px = size === "sm" ? 16 : 18;
  return (
    <Link className={buttonClass({ variant, size, block }, className)} {...rest}>
      {icon && <Icon name={icon} size={px} />}
      {children}
      {iconEnd && <Icon name={iconEnd} size={px} />}
    </Link>
  );
}

export type IconButtonProps = Omit<ComponentProps<"button">, "children"> & {
  icon: IconName;
  /** Required: what pressing it does. Also shown as the native title. */
  label: string;
  variant?: ButtonVariant;
  size?: ButtonSize;
  busy?: boolean;
  children?: ReactNode;
};

export function IconButton({ icon, label, variant = "quiet", size = "md", busy, className, onClick, type = "button", children, ...rest }: IconButtonProps) {
  const px = size === "sm" ? 16 : 20;
  const square = { sm: "w-8 px-0", md: "w-10 px-0", lg: "w-12 px-0" }[size];
  return (
    <button
      type={type}
      aria-label={label}
      title={label}
      aria-busy={busy || undefined}
      aria-disabled={busy || undefined}
      onClick={(event) => {
        if (busy) event.preventDefault();
        else onClick?.(event);
      }}
      className={buttonClass({ variant, size }, cn(square, className))}
      {...rest}
    >
      {busy ? <Spinner size={px} /> : <Icon name={icon} size={px} />}
      {children}
    </button>
  );
}
