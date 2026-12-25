"use client";

import { useEffect, useRef, useState } from "react";
import { Button, IconButton, type ButtonProps } from "./button";

/**
 * Copies text on any origin. `navigator.clipboard` exists only on https and
 * localhost, and this app is mostly opened at http://<LAN address>, so the
 * old selection copy is the fallback. `near` keeps the helper field inside an
 * open dialog, where the rest of the page is inert.
 */
export async function copyText(text: string, near?: Element | null): Promise<boolean> {
  try {
    if (navigator.clipboard) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Permission refused: try the selection copy.
  }
  const host = near?.closest("dialog, [popover]") ?? document.body;
  const before = document.activeElement as HTMLElement | null;
  const area = document.createElement("textarea");
  area.value = text;
  area.readOnly = true;
  area.setAttribute("aria-hidden", "true");
  area.style.cssText = "position:fixed;top:0;left:0;width:1px;height:1px;padding:0;border:0;opacity:0;font-size:16px";
  host.append(area);
  area.focus({ preventScroll: true });
  area.setSelectionRange(0, text.length);
  let done = false;
  try {
    done = document.execCommand("copy");
  } catch {
    done = false;
  }
  area.remove();
  before?.focus({ preventScroll: true });
  return done;
}

export type CopyButtonProps = Omit<ButtonProps, "onClick" | "children" | "icon" | "value"> & {
  /** The text to copy. */
  value: string;
  /** What it copies: "Copy address". */
  label?: string;
  /** Icon only; the label becomes its accessible name. */
  iconOnly?: boolean;
};

export function CopyButton({ value, label = "Copy", iconOnly, size = "sm", variant, ...rest }: CopyButtonProps) {
  const [result, setResult] = useState<"idle" | "done" | "failed">("idle");
  const timer = useRef(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const text = { idle: label, done: "Copied", failed: "Select it and copy" }[result];
  const icon = ({ idle: "copy", done: "check", failed: "warn" } as const)[result];
  const onClick = async (event: React.MouseEvent<HTMLButtonElement>) => {
    const ok = await copyText(value, event.currentTarget);
    setResult(ok ? "done" : "failed");
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setResult("idle"), ok ? 1800 : 4000);
  };
  return (
    <>
      {iconOnly ? (
        <IconButton icon={icon} label={text} size={size} variant={variant ?? "quiet"} onClick={onClick} {...rest} />
      ) : (
        <Button icon={icon} size={size} variant={variant} onClick={onClick} {...rest}>
          {text}
        </Button>
      )}
      <span role="status" className="sr-only">
        {result === "idle" ? "" : text}
      </span>
    </>
  );
}
