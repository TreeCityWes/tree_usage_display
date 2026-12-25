"use client";

import { Icon, IconButton } from "@/components/ui";
import { cn } from "@/lib/utils";
import { useConfig } from "./use-config";

/** What became of the last change. Never moves the page: it hangs under the section strip on phones, under the list on desktop. */
export function SaveStatus() {
  const { busy, error, note, setError } = useConfig();
  const text = error ?? (busy ? "Saving" : note);
  return (
    <div className="lg:mt-3 lg:min-h-12">
      <div role="status" className="sr-only">
        {error ? "" : text}
      </div>
      <div role="alert" className="sr-only">
        {error}
      </div>
      {text && (
        <div
          aria-hidden={error ? undefined : true}
          className={cn(
            "flex items-start gap-2 px-3 text-sm max-lg:absolute max-lg:top-full max-lg:right-4 max-lg:mt-2 max-lg:rounded-md max-lg:border max-lg:bg-raised max-lg:shadow-float",
            error ? "rounded-md py-1 text-crit max-lg:left-4 max-lg:border-crit lg:border lg:border-crit/50 lg:bg-soft-crit" : "py-2 text-text max-lg:border-edge",
          )}
        >
          <Icon name={error ? "crit" : busy ? "refresh" : "check"} size={18} className={cn(error ? "mt-2.5" : "mt-px", busy && !error && "ui-spin", !busy && !error && "text-ok")} />
          <span className={cn("min-w-0 flex-1 break-words", error && "py-2")}>{text}</span>
          {error && <IconButton icon="close" label="Dismiss" className="-mr-2 text-crit" onClick={() => setError(null)} />}
        </div>
      )}
    </div>
  );
}
