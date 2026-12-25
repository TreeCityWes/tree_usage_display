"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Button, IconButton } from "./button";
import { Icon, type IconName } from "./icon";

export type ToastTone = "neutral" | "ok" | "warn" | "crit";
export type ToastOptions = {
  /** What happened, in a few words. */
  title: string;
  /** What to do next, if anything. */
  detail?: string;
  tone?: ToastTone;
  action?: { label: string; onClick: () => void };
  /** Milliseconds; 5000 by default. `crit` and toasts with an action stay until dismissed. 0 = stay. */
  duration?: number;
};
type ToastItem = ToastOptions & { id: number };
type ToastApi = { toast: (options: ToastOptions | string) => number; dismiss: (id: number) => void };

const Toasts = createContext<ToastApi>({ toast: () => 0, dismiss: () => undefined });

/** `const { toast } = useToast(); toast({ title: "Settings saved", tone: "ok" })` */
export const useToast = () => useContext(Toasts);

const MAX = 3;
const LOOK: Record<ToastTone, { icon: IconName; colour: string }> = {
  neutral: { icon: "info", colour: "text-dim" },
  ok: { icon: "ok", colour: "text-ok" },
  warn: { icon: "warn", colour: "text-warn" },
  crit: { icon: "crit", colour: "text-crit" },
};

function ToastCard({ item, dismiss }: { item: ToastItem; dismiss: (id: number) => void }) {
  const [held, setHeld] = useState(false);
  const tone = item.tone ?? "neutral";
  const wait = item.duration ?? (tone === "crit" || item.action ? 0 : 5000);
  useEffect(() => {
    if (held || !wait) return;
    const timer = window.setTimeout(() => dismiss(item.id), wait);
    return () => window.clearTimeout(timer);
  }, [held, wait, item.id, dismiss]);
  return (
    <li
      onPointerEnter={() => setHeld(true)}
      onPointerLeave={() => setHeld(false)}
      onFocus={() => setHeld(true)}
      onBlur={() => setHeld(false)}
      className="ui-float pointer-events-auto flex items-start gap-2.5 rounded-md border border-edge bg-raised py-2 pr-2 pl-3.5 text-sm text-text shadow-float"
    >
      <Icon name={LOOK[tone].icon} className={cn("mt-2.5", LOOK[tone].colour)} />
      <div className="min-w-0 flex-1 py-2.5">
        <p className="font-semibold">{item.title}</p>
        {item.detail && <p className="mt-0.5 text-dim">{item.detail}</p>}
        {item.action && (
          <Button
            size="sm"
            className="mt-2"
            onClick={() => {
              item.action?.onClick();
              dismiss(item.id);
            }}
          >
            {item.action.label}
          </Button>
        )}
      </div>
      <IconButton icon="close" label="Dismiss" onClick={() => dismiss(item.id)} />
    </li>
  );
}

/** Mounted once in the root layout. Shows above everything, dialogs included. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const nextId = useRef(1);
  const list = useRef<HTMLOListElement>(null);

  const dismiss = useCallback((id: number) => setItems((prev) => prev.filter((t) => t.id !== id)), []);
  const toast = useCallback((options: ToastOptions | string) => {
    const id = nextId.current++;
    setItems((prev) => [...prev, { ...(typeof options === "string" ? { title: options } : options), id }].slice(-MAX));
    return id;
  }, []);
  const api = useMemo(() => ({ toast, dismiss }), [toast, dismiss]);

  const newest = items.at(-1);
  useEffect(() => {
    const el = list.current;
    if (!el?.showPopover) return;
    // Re-entering the top layer puts the list above a dialog that opened after it.
    if (el.matches(":popover-open")) el.hidePopover();
    if (newest) el.showPopover();
  }, [newest]);

  const spoken = newest ? [newest.title, newest.detail].filter(Boolean).join(". ") : "";
  const urgent = newest?.tone === "crit";
  return (
    <Toasts.Provider value={api}>
      {children}
      <div className="sr-only" role="status">
        {urgent ? "" : spoken}
      </div>
      <div className="sr-only" role="alert">
        {urgent ? spoken : ""}
      </div>
      <ol
        ref={list}
        popover="manual"
        aria-label="Notifications"
        className={cn(
          "pointer-events-none fixed inset-auto right-0 bottom-0 z-50 m-0 w-full flex-col gap-2 overflow-visible border-0 bg-transparent p-4 sm:w-96",
          "max-md:pb-[calc(4.75rem+env(safe-area-inset-bottom))]",
          items.length ? "flex" : "hidden",
        )}
      >
        {items.map((item) => (
          <ToastCard key={item.id} item={item} dismiss={dismiss} />
        ))}
      </ol>
    </Toasts.Provider>
  );
}
