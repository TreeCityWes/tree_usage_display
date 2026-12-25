"use client";

import { cloneElement, useCallback, useEffect, useId, useRef, useState, type FocusEvent, type MouseEvent, type ReactElement, type ReactNode } from "react";
import type { Align, Side } from "@/lib/ui-place";
import { cn } from "@/lib/utils";
import { FLOAT_CLASS, useEscape, useFloating } from "./floating";
import { Icon } from "./icon";

type TriggerProps = { onClick?: (event: MouseEvent<HTMLElement>) => void; "aria-expanded"?: boolean; "aria-haspopup"?: "dialog"; "aria-controls"?: string };

export type PopoverProps = {
  /** Names the panel for screen readers. */
  label: string;
  /** One Button or IconButton. It gets the click handler and ARIA state. */
  trigger: ReactElement<TriggerProps>;
  side?: Side;
  align?: Align;
  className?: string;
  /** Content, or a function given `close`. */
  children: ReactNode | ((close: () => void) => ReactNode);
};

/** A small panel beside its trigger. Closes on Escape, an outside press, or tabbing away. */
export function Popover({ label, trigger, side = "bottom", align = "end", className, children }: PopoverProps) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const anchor = useRef<HTMLSpanElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  useFloating(panel, anchor, open, side, align);

  const close = useCallback(() => {
    // Give focus back only if it was inside; an outside press has already moved it.
    if (document.getElementById(id)?.contains(document.activeElement)) {
      document.querySelector<HTMLElement>(`[aria-controls="${id}"]`)?.focus();
    }
    setOpen(false);
  }, [id]);
  useEscape(open, close);

  useEffect(() => {
    if (!open) return;
    const el = panel.current;
    (el?.querySelector<HTMLElement>("[data-autofocus]") ?? el)?.focus({ preventScroll: true });
    const onDown = (event: PointerEvent) => {
      const at = event.target as Node;
      if (!el?.contains(at) && !anchor.current?.contains(at)) setOpen(false);
    };
    document.addEventListener("pointerdown", onDown, true);
    return () => document.removeEventListener("pointerdown", onDown, true);
  }, [open]);

  const onBlur = (event: FocusEvent) => {
    const to = event.relatedTarget as Node | null;
    if (to && !panel.current?.contains(to) && !anchor.current?.contains(to)) setOpen(false);
  };

  return (
    <>
      <span ref={anchor} className="contents">
        {cloneElement(trigger, {
          "aria-expanded": open,
          "aria-haspopup": "dialog",
          "aria-controls": open ? id : undefined,
          onClick: (event) => {
            trigger.props.onClick?.(event);
            if (!event.defaultPrevented) setOpen((v) => !v);
          },
        })}
      </span>
      {open && (
        <div ref={panel} id={id} popover="manual" role="dialog" aria-label={label} tabIndex={-1} onBlur={onBlur} className={cn(FLOAT_CLASS, "w-72 p-4 text-sm outline-none", className)}>
          {typeof children === "function" ? children(close) : children}
        </div>
      )}
    </>
  );
}

const TIP_CLASS = cn(FLOAT_CLASS, "w-max max-w-[min(18rem,calc(100vw-16px))] px-3 py-2 text-[0.8125rem] leading-snug");

/**
 * A short hint for a control that already has a label, shown on hover, keyboard
 * focus and tap. Never the only place something important is said.
 */
export function Tooltip({ content, side = "top", children }: { content: ReactNode; side?: Side; children: ReactElement }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const anchor = useRef<HTMLSpanElement>(null);
  const panel = useRef<HTMLSpanElement>(null);
  const timer = useRef(0);
  useFloating(panel, anchor, open, side, "center");
  const hide = useCallback(() => {
    window.clearTimeout(timer.current);
    setOpen(false);
  }, []);
  useEscape(open, hide);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  useEffect(() => {
    const target = anchor.current?.firstElementChild;
    if (!open || !target) return;
    target.setAttribute("aria-describedby", id);
    return () => target.removeAttribute("aria-describedby");
  }, [open, id]);
  const later = (next: boolean, ms: number) => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setOpen(next), ms);
  };
  return (
    <>
      <span
        ref={anchor}
        className="contents"
        onPointerOver={(event) => event.pointerType === "mouse" && later(true, 300)}
        onPointerOut={(event) => event.pointerType === "mouse" && later(false, 80)}
        onPointerUp={(event) => {
          if (event.pointerType === "mouse") return;
          // A tap shows it long enough to read, whatever else the control does.
          window.clearTimeout(timer.current);
          setOpen(true);
          timer.current = window.setTimeout(() => setOpen(false), 3000);
        }}
        onFocus={(event) => (event.target as HTMLElement).matches(":focus-visible") && later(true, 0)}
        onBlur={hide}
      >
        {children}
      </span>
      {open && (
        <span ref={panel} id={id} popover="manual" role="tooltip" className={cn(TIP_CLASS, "pointer-events-none")}>
          {content}
        </span>
      )}
    </>
  );
}

export type InfoTipProps = {
  /** The button's name: "About burn rate". Not needed with `term`. */
  label?: string;
  /** Makes the word itself the button, with a dotted underline, instead of an info icon. */
  term?: string;
  side?: Side;
  /** One or two plain sentences. */
  children: ReactNode;
  className?: string;
};

/** Explains a term. Opens by tap, click or keyboard, and on hover with a mouse; a click keeps it open. */
export function InfoTip({ label, term, side = "top", children, className }: InfoTipProps) {
  const [open, setOpen] = useState<false | "hover" | "pinned">(false);
  const anchor = useRef<HTMLSpanElement>(null);
  const panel = useRef<HTMLSpanElement>(null);
  const timer = useRef(0);
  const shown = open !== false;
  useFloating(panel, anchor, shown, side, "center");
  const hide = useCallback(() => {
    window.clearTimeout(timer.current);
    setOpen(false);
  }, []);
  useEscape(shown, hide);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  useEffect(() => {
    if (!shown) return;
    const onDown = (event: PointerEvent) => {
      const at = event.target as Node;
      if (!panel.current?.contains(at) && !anchor.current?.contains(at)) hide();
    };
    document.addEventListener("pointerdown", onDown, true);
    return () => document.removeEventListener("pointerdown", onDown, true);
  }, [shown, hide]);
  const hover = (enter: boolean) => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setOpen((v) => (v === "pinned" ? v : enter ? "hover" : false)), enter ? 200 : 150);
  };
  return (
    <span
      ref={anchor}
      className={cn(term ? "inline" : "inline-flex align-middle", className)}
      onPointerEnter={(event) => event.pointerType === "mouse" && hover(true)}
      onPointerLeave={(event) => event.pointerType === "mouse" && hover(false)}
      onBlur={(event) => {
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget as Node)) hide();
      }}
    >
      <button
        type="button"
        aria-label={term ? undefined : (label ?? "More about this")}
        aria-expanded={shown}
        onClick={() => {
          window.clearTimeout(timer.current);
          setOpen((v) => (v === "pinned" ? false : "pinned"));
        }}
        className={
          term
            ? "cursor-help rounded-[2px] underline decoration-edge decoration-dotted decoration-2 underline-offset-4 hover:decoration-focus"
            : "hit-40 grid size-5 cursor-help place-items-center rounded-full text-dim hover:text-text"
        }
      >
        {term ?? <Icon name="info" size={16} />}
      </button>
      {/* Always mounted, so screen readers announce the text when it appears. */}
      <span role="status" className="contents">
        {shown && (
          <span ref={panel} popover="manual" className={TIP_CLASS}>
            {children}
          </span>
        )}
      </span>
    </span>
  );
}
