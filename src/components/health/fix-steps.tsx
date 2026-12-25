import { ButtonLink, CopyButton } from "@/components/ui";
import { FEEDS_HREF, feedSettingsHref } from "@/lib/feed-link";
import type { FixStep } from "@/lib/types";
import { cn } from "@/lib/utils";

/** What to do, in order, with commands to copy and pages to open. With `feed`, a link to the feed settings opens that one. */
export function FixSteps({ steps, feed, className }: { steps: readonly FixStep[]; feed?: string; className?: string }) {
  if (steps.length === 0) return null;
  const numbered = steps.length > 1;
  const List = numbered ? "ol" : "ul";
  return (
    <List className={cn("flex flex-col gap-2.5 text-sm text-text", className)}>
      {steps.map((step, i) => {
        const outside = step.href?.startsWith("https://");
        return (
          <li key={i} className="flex items-baseline gap-2.5">
            {numbered && (
              <span aria-hidden="true" className="t-num grid size-5 shrink-0 place-items-center rounded-sm border border-edge text-xs text-dim">
                {i + 1}
              </span>
            )}
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1.5">
              <span className="max-w-prose min-w-0 text-pretty">{step.text}</span>
              {step.command && (
                <span className="inline-flex max-w-full items-center gap-1 rounded-sm border border-line bg-well pl-3">
                  <code className="t-num min-w-0 py-1.5 text-sm break-all text-text select-all">{step.command}</code>
                  <CopyButton iconOnly value={step.command} label={`Copy the command ${step.command}`} />
                </span>
              )}
              {step.href && (
                <ButtonLink
                  size="sm"
                  href={feed && step.href === FEEDS_HREF ? feedSettingsHref(feed) : step.href}
                  iconEnd={outside ? "external" : "chevron-right"}
                  {...(outside ? { target: "_blank", rel: "noreferrer" } : {})}
                >
                  {step.linkLabel ?? "Open"}
                </ButtonLink>
              )}
            </div>
          </li>
        );
      })}
    </List>
  );
}
