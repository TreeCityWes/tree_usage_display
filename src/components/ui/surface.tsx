import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Icon, type IconName } from "./icon";

export type CardProps = ComponentProps<"section"> & {
  /** Inner spacing: none for lists and media that reach the edges. */
  pad?: "none" | "sm" | "md";
  as?: "section" | "div" | "article" | "li";
};

export function Card({ pad = "md", as = "section", className, ...rest }: CardProps) {
  const Tag = as as "section";
  return <Tag className={cn("min-w-0 rounded-md border border-line bg-panel", { none: "", sm: "p-3", md: "p-4 sm:p-5" }[pad], className)} {...rest} />;
}

export type CardHeaderProps = {
  title: ReactNode;
  /** One sentence under the title. */
  description?: ReactNode;
  /** Only for a provider's own mark. Other cards have a title alone. */
  icon?: IconName;
  /** Buttons or a status on the right. */
  actions?: ReactNode;
  /** Heading level; 2 by default. */
  level?: 2 | 3 | 4;
  id?: string;
  className?: string;
};

export function CardHeader({ title, description, icon, actions, level = 2, id, className }: CardHeaderProps) {
  const Heading = `h${level}` as "h2";
  return (
    <div className={cn("mb-4 flex flex-wrap items-start justify-between gap-x-4 gap-y-2", className)}>
      <div className="flex min-w-0 flex-1 basis-48 gap-2.5">
        {icon && <Icon name={icon} className="mt-0.5 text-dim" />}
        <div className="min-w-0">
          <Heading id={id} className="font-heading text-lg leading-snug font-semibold text-text">
            {title}
          </Heading>
          {description && <p className="mt-0.5 max-w-prose text-sm text-dim">{description}</p>}
        </div>
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export type EmptyStateProps = {
  icon?: IconName;
  title: string;
  /** Why it is empty and what to do. */
  children?: ReactNode;
  /** Usually one Button or ButtonLink. */
  action?: ReactNode;
  className?: string;
};

export function EmptyState({ icon = "gauge", title, children, action, className }: EmptyStateProps) {
  return (
    <div className={cn("flex flex-col items-center px-4 py-10 text-center", className)}>
      <span className="grid size-12 place-items-center rounded-md border border-line bg-well text-dim">
        <Icon name={icon} size={24} />
      </span>
      <p className="mt-4 font-heading text-lg font-semibold text-text">{title}</p>
      {children && <div className="mt-1 max-w-[46ch] text-sm text-pretty text-dim">{children}</div>}
      {action && <div className="mt-5 flex flex-wrap justify-center gap-2">{action}</div>}
    </div>
  );
}

/** A placeholder the size of what is loading. Put `aria-busy` on the region that contains it. */
export function Skeleton({ className }: { className?: string }) {
  return <span aria-hidden="true" className={cn("ui-pulse block h-4 rounded-sm bg-line", className)} />;
}

export type DisclosureProps = Omit<ComponentProps<"details">, "title"> & {
  title: ReactNode;
  /** Shown on the right of the title: a count, a status. */
  meta?: ReactNode;
};

/** Native details, so in-page search opens it. Give several the same `name` to allow one open at a time. */
export function Disclosure({ title, meta, className, children, ...rest }: DisclosureProps) {
  return (
    <details className={cn("ui-disclosure group rounded-md border border-line bg-panel", className)} {...rest}>
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2.5 rounded-md px-4 py-2.5 text-sm font-medium text-text hover:bg-hover">
        <Icon name="chevron-right" size={16} className="text-dim transition-transform group-open:rotate-90" />
        <span className="min-w-0 flex-1">{title}</span>
        {meta && <span className="text-dim">{meta}</span>}
      </summary>
      <div className="border-t border-line px-4 py-4 text-sm">{children}</div>
    </details>
  );
}
