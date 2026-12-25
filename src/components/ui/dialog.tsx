"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { IconButton } from "./button";

export type DialogProps = {
  open: boolean;
  /** Called for Escape, a press outside and the close button. Set `open` to false in it. */
  onClose: () => void;
  title: string;
  description?: ReactNode;
  /** Buttons, main action last. */
  footer?: ReactNode;
  size?: "sm" | "md" | "lg";
  /** False while work is running that must not be abandoned: hides the close button and ignores Escape. */
  dismissible?: boolean;
  children?: ReactNode;
};

/**
 * Native modal dialog; a bottom sheet on phones. Focus moves to the element
 * marked `data-autofocus`, else to the dialog, and returns to where it was.
 * Content is mounted only while open, so its state starts fresh each time.
 */
export function Dialog({ open, onClose, title, description, footer, size = "sm", dismissible = true, children }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const downOnBackdrop = useRef(false);
  const id = useId();

  useEffect(() => {
    const el = ref.current;
    if (!open || !el) return;
    if (!el.open) el.showModal();
    (el.querySelector<HTMLElement>("[data-autofocus]") ?? el).focus();
    return () => el.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      tabIndex={-1}
      aria-labelledby={`${id}-title`}
      aria-describedby={description ? `${id}-note` : undefined}
      onCancel={(event) => {
        // The page owns `open`; the browser only asks.
        event.preventDefault();
        if (event.target === event.currentTarget && dismissible) onClose();
      }}
      onClose={(event) => {
        // Browsers may force-close on a second Escape; keep the page's state in step.
        if (event.target === event.currentTarget && open && !event.currentTarget.open) onClose();
      }}
      onPointerDown={(event) => {
        downOnBackdrop.current = event.target === event.currentTarget;
      }}
      onClick={(event) => {
        if (dismissible && downOnBackdrop.current && event.target === event.currentTarget) onClose();
      }}
      className={cn(
        "ui-dialog fixed m-auto max-h-[calc(100dvh-2rem)] w-[calc(100vw-2rem)] overflow-hidden rounded-md border border-edge bg-panel p-0 text-text shadow-float outline-none",
        "max-sm:mx-0 max-sm:mb-0 max-sm:w-full max-sm:max-w-full max-sm:rounded-b-none max-sm:border-x-0 max-sm:border-b-0",
        { sm: "sm:max-w-md", md: "sm:max-w-xl", lg: "sm:max-w-3xl" }[size],
      )}
    >
      {open && (
        <div className="flex max-h-[calc(100dvh-2rem)] flex-col">
          <header className="flex items-start gap-3 px-5 pt-4 pb-3">
            <div className="min-w-0 flex-1 py-1.5">
              <h2 id={`${id}-title`} className="font-heading text-xl leading-snug font-semibold">
                {title}
              </h2>
              {description && (
                <p id={`${id}-note`} className="mt-1 text-sm text-dim">
                  {description}
                </p>
              )}
            </div>
            {dismissible && <IconButton icon="close" label="Close" onClick={onClose} className="-mr-2" />}
          </header>
          {children && <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-5 text-sm">{children}</div>}
          {footer && (
            <footer className="flex flex-wrap justify-end gap-2 border-t border-line px-5 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))]">{footer}</footer>
          )}
        </div>
      )}
    </dialog>
  );
}
