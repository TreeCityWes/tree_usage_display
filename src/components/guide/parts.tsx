"use client";

import type { ReactNode } from "react";
import { CopyButton, Icon, type IconName } from "@/components/ui";
import { cn } from "@/lib/utils";

/** Space kept above a section when a link jumps to it: the section strip sits there on phones. */
export const JUMP = "scroll-mt-20 md:scroll-mt-6";

/** One chapter of the guide. Its heading links to itself. */
export function Section({ id, title, intro, children }: { id: string; title: string; intro?: ReactNode; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} data-guide-section="" tabIndex={-1} className={cn("flex min-w-0 flex-col gap-4 outline-none", JUMP)}>
      <div>
        <h2 id={`${id}-title`} className="font-heading text-2xl leading-tight font-semibold text-balance text-text">
          <a href={`#${id}`} className="group hit-40 inline-flex items-center gap-2 rounded-sm">
            {title}
            <Icon name="link" size={16} className="text-dim opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100" />
          </a>
        </h2>
        {intro && <p className="mt-1.5 max-w-prose text-base text-dim">{intro}</p>}
      </div>
      {children}
    </section>
  );
}

/** Numbered steps. */
export function Steps({ children }: { children: ReactNode }) {
  return <ol className="flex max-w-prose list-none flex-col gap-4 [counter-reset:step]">{children}</ol>;
}

export function Step({ title, children }: { title: ReactNode; children?: ReactNode }) {
  return (
    <li className="grid grid-cols-[1.75rem_minmax(0,1fr)] gap-x-3 [counter-increment:step] before:t-num before:flex before:size-7 before:items-center before:justify-center before:rounded-full before:border before:border-edge before:text-sm before:text-text before:content-[counter(step)]">
      <div className="flex min-w-0 flex-col gap-2 pt-0.5">
        <p className="text-base font-medium text-text">{title}</p>
        {children && <div className="flex flex-col gap-2 text-sm text-dim">{children}</div>}
      </div>
    </li>
  );
}

/** A command or address to copy. */
export function Code({ children, label = "Copy command" }: { children: string; label?: string }) {
  return (
    <div className="flex items-start gap-1 rounded-sm border border-line bg-well py-1 pr-1 pl-3">
      <pre tabIndex={0} className="min-w-0 flex-1 overflow-x-auto py-2 font-mono text-[0.8125rem] leading-5 text-text">{children}</pre>
      <CopyButton value={children} label={label} iconOnly />
    </div>
  );
}

/** A file name, setting or key inside a sentence. */
export function Name({ children }: { children: ReactNode }) {
  return <code className="rounded-[3px] bg-well px-1 py-0.5 font-mono text-[0.9em] break-words text-text">{children}</code>;
}

/** A link inside running text. */
export function TextLink({ href, children }: { href: string; children: ReactNode }) {
  const away = href.startsWith("http");
  return (
    <a href={href} {...(away ? { target: "_blank", rel: "noreferrer" } : {})} className="rounded-sm text-accent underline underline-offset-3 hover:text-text">
      {children}
    </a>
  );
}

/** Short facts with a shape in front. */
export function Facts({ items, icon = "chevron-right" }: { items: ReactNode[]; icon?: IconName }) {
  return (
    <ul className="flex max-w-prose flex-col gap-2 text-sm text-dim">
      {items.map((item, i) => (
        <li key={i} className="grid grid-cols-[1rem_minmax(0,1fr)] gap-2">
          <Icon name={icon} size={16} className="mt-0.5 text-dim" />
          <span>{item}</span>
        </li>
      ))}
    </ul>
  );
}
