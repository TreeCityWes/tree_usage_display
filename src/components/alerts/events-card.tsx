"use client";

import { useState } from "react";
import { useConfig } from "@/components/settings/use-config";
import { Card, CardHeader, Icon, Select, Switch } from "@/components/ui";
import type { AlertPrefs } from "@/lib/types";

const EVENTS: { key: "onCrit" | "onRecover" | "onReset" | "onWarn" | "onStale"; label: string; hint: string }[] = [
  { key: "onCrit", label: "Critical", hint: "A feed reaches its critical mark. At most once an hour per feed." },
  { key: "onRecover", label: "Back to normal", hint: "A critical feed drops below its warning mark." },
  { key: "onReset", label: "Limit reset", hint: "A window starts over after at least half of it was used, so you can carry on." },
  { key: "onWarn", label: "Warning", hint: "A feed reaches its warning mark. At most once an hour per feed." },
  { key: "onStale", label: "No readings", hint: "A provider has not answered for ten minutes, with the reason and what to do." },
];

const TELEGRAM = [
  { key: "telegramWeekly", label: "Weekly subscription report", hint: "Mondays from 9 AM. Includes the monthly prices you enter in Insights, quota left at resets and plans to review." },
  { key: "telegramMorning", label: "Morning budget", hint: "At 8 AM, see what’s left, today’s budget and which subscription has room." },
  { key: "telegramForecast", label: "Early warning", hint: "When a limit looks likely to run out before reset in the next 24 hours. Not repeated for a limit until the time it named has passed." },
  { key: "telegramEvening", label: "Evening recap", hint: "At 8 PM, check remaining quota and changes since today’s first reading." },
] as const;

const REMINDERS = [0, 15, 30, 60, 120, 240, 720, 1440];
const reminderLabel = (min: number) =>
  min === 0 ? "Do not repeat" : min === 1440 ? "Once a day" : min % 60 ? `Every ${min} minutes` : min === 60 ? "Every hour" : `Every ${min / 60} hours`;

/** Which events send a message, and what quiet hours do to them. */
export function EventsCard() {
  const { config, quiet, saveConfig } = useConfig();
  /** What was just switched, until the server has it. */
  const [draft, setDraft] = useState<AlertPrefs>({});
  const saved = config?.alertPrefs;
  if (!saved) return null;
  const prefs = { ...saved, ...draft };

  const save = async (patch: AlertPrefs) => {
    setDraft((prev) => ({ ...prev, ...patch }));
    await saveConfig({ alertPrefs: patch });
    // Saved or refused, what the server holds is now the truth.
    setDraft((prev) => Object.fromEntries(Object.entries(prev).filter(([key]) => !(key in patch))));
  };
  const reminders = REMINDERS.includes(prefs.reminderMin) ? REMINDERS : [...REMINDERS, prefs.reminderMin].sort((a, b) => a - b);

  return (
    <Card aria-labelledby="alerts-what">
      <CardHeader
        id="alerts-what"
        title="What to send"
        description={
          <>
            Each feed has its own warning and critical marks, set under{" "}
            <a href="#feeds" className="font-medium text-text underline underline-offset-4">
              Feeds
            </a>
            .
          </>
        }
      />
      <div className="flex flex-col divide-y divide-line border-y border-line">
        {EVENTS.map(({ key, label, hint }) => (
          <Switch key={key} className="py-2.5" label={label} hint={hint} checked={prefs[key]} onCheckedChange={(on) => void save({ [key]: on })} />
        ))}
      </div>
      <h3 className="mt-5 font-medium">Telegram only</h3>
      <p className="my-2 text-sm text-dim">
        Requires a connected Telegram bot. Times use the server clock. Summaries wait up to four hours for a collection outside quiet hours.
      </p>
      <div className="flex flex-col divide-y divide-line border-y border-line">
        {TELEGRAM.map(({ key, label, hint }) => (
          <Switch key={key} className="py-2.5" label={label} hint={hint} checked={prefs[key]} onCheckedChange={(on) => void save({ [key]: on })} />
        ))}
      </div>
      <div className="mt-4 grid gap-x-6 gap-y-4 sm:grid-cols-2">
        <Select
          label="While a feed stays critical"
          options={reminders.map((min) => ({ value: String(min), label: reminderLabel(min) }))}
          value={String(prefs.reminderMin)}
          disabled={!prefs.onCrit}
          hint={prefs.onCrit ? "Repeats the message with the latest number." : "Switch on Critical first."}
          onValueChange={(value) => void save({ reminderMin: Number(value) })}
        />
        <div>
          <Switch
            label="Wait during quiet hours"
            hint={
              quiet
                ? `From ${quiet.start} to ${quiet.end}, server time. What was held arrives as one summary at ${quiet.end}.`
                : "Holds alerts overnight and sends one summary in the morning."
            }
            checked={prefs.quietHours}
            onCheckedChange={(on) => void save({ quietHours: on })}
          />
          {(!quiet || prefs.quietHours) && (
            <p className="mt-1.5 flex gap-1.5 text-[0.8125rem] text-dim">
              <Icon name={quiet ? "moon" : "info"} size={16} className="mt-px" />
              <span>
                {quiet ? "The screens dim at the same times. " : "No quiet hours are set yet, so nothing is held. "}
                <a href="#display" className="font-medium text-text underline underline-offset-4">
                  {quiet ? "Change the times" : "Set the times"}
                </a>
              </span>
            </p>
          )}
        </div>
      </div>
    </Card>
  );
}
