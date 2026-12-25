"use client";

import { phosphor } from "@/lib/theme";
import { panelStyle } from "./controls";
import { SecretFieldCard } from "./secret-field";
import { useConfig } from "./use-config";

/** Where the server sends a message when a feed goes critical or recovers. */
export function AlertsSection() {
  const { secretFields } = useConfig();
  const alertFields = secretFields.filter((field) => field.provider === "Alerts");

  return (
    <section className="rounded-sm p-4" style={panelStyle}>
      <h2 className="text-[11px] tracking-[0.22em]" style={{ color: phosphor.accent }}>
        ALERTS
      </h2>
      <p className="mt-1 mb-3 text-[11px]" style={{ color: phosphor.dim }}>
        When a feed crosses its CRIT%, the server posts one webhook message (and one on
        recovery), at most one per feed per hour.
      </p>
      <div className="flex flex-col gap-2">
        {alertFields.map((field) => (
          <SecretFieldCard key={field.key} field={field} />
        ))}
      </div>
    </section>
  );
}
