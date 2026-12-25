"use client";

import { useId, useState } from "react";
import { Button, Dialog, Disclosure, Icon, Input, Segmented, Select } from "@/components/ui";
import { LABEL_MAX, SHORT_MAX, UNIT_MAX } from "@/lib/backup";
import type { WindowKey } from "@/lib/types";
import type { FeedDraft } from "../types";
import { useConfig } from "../use-config";
import { useFeeds } from "./context";
import { limitsFor, type FeedTemplate, type Period } from "./manual";
import { IngestSnippet } from "./manual-usage";

const PER = [
  { value: "hour", label: "an hour" },
  { value: "day", label: "a day" },
  { value: "week", label: "a week" },
  { value: "month", label: "a month" },
];
const SLOTS: { slot: WindowKey; label: string }[] = [
  { slot: "hour", label: "Per hour" },
  { slot: "day", label: "Per day" },
  { slot: "week", label: "Per week" },
];

/** The form's starting text for a template. */
export function draftFor(template: FeedTemplate): FeedDraft {
  const { label, short, unit, group, amount, per } = template;
  return { label, short, unit, group, ...limitText(amount, per) };
}

function limitText(amount: string, per: Period): Record<WindowKey, string> {
  const n = Number(amount);
  if (!(n > 0)) return { hour: "", day: "", week: "" };
  const { hour, day, week } = limitsFor(n, per);
  return { hour: String(hour), day: String(day), week: String(week) };
}

/** A feed for the user's own numbers. The parent puts the template into `feedDraft` before opening it. */
export function CreateFeed({ template, onClose }: { template: FeedTemplate; onClose: () => void }) {
  const { addManualFeed, busy, draftValid, error, feedDraft, feeds, setFeedDraft } = useConfig();
  const { refresh, reveal } = useFeeds();
  const [amount, setAmount] = useState(template.amount);
  const [per, setPer] = useState<Period>(template.per);
  const [made, setMade] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const formId = useId();
  const set = (patch: Partial<FeedDraft>) => setFeedDraft((prev) => ({ ...prev, ...patch }));
  const amountBad = amount !== "" && !(Number(amount) > 0);

  if (made) {
    const feed = feeds.find((item) => item.id === made);
    return (
      <Dialog
        open
        size="md"
        onClose={onClose}
        title={`${feed?.label ?? "The feed"} is ready`}
        description="It stays at zero until something logs to it. Run this wherever the usage happens; each run adds 1."
        footer={
          <Button
            variant="primary"
            data-autofocus
            onClick={() => {
              onClose();
              reveal(made);
            }}
          >
            Done
          </Button>
        }
      >
        <IngestSnippet feedId={made} />
      </Dialog>
    );
  }

  return (
    <Dialog
      open
      size="md"
      onClose={onClose}
      dismissible={!busy}
      title={template.key === "blank" ? "Track your own number" : template.title}
      description="Nothing is collected for this feed. Your own scripts, or you, add to it."
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" form={formId} busy={busy} disabled={!draftValid}>
            {busy ? "Creating" : "Create feed"}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        className="flex flex-col gap-5 pt-1"
        onSubmit={(event) => {
          event.preventDefault();
          if (busy || !draftValid) return;
          void addManualFeed().then((id) => {
            setFailed(id === null);
            if (id) setMade(id);
            void refresh();
          });
        }}
      >
        <Input data-autofocus label="Name" placeholder="Build minutes" maxLength={LABEL_MAX} autoComplete="off" value={feedDraft.label} onValueChange={(label) => set({ label })} />
        <div className="grid grid-cols-2 items-start gap-3 sm:grid-cols-3">
          <Input
            label="Limit"
            mono
            inputMode="decimal"
            autoComplete="off"
            error={amountBad ? "Use a number above 0." : undefined}
            value={amount}
            onValueChange={(value) => {
              setAmount(value);
              set(limitText(value, per));
            }}
          />
          <Input label="Counted in" maxLength={UNIT_MAX} autoComplete="off" value={feedDraft.unit} onValueChange={(unit) => set({ unit })} />
          <Select
            label="For"
            fieldClassName="col-span-2 sm:col-span-1"
            options={PER}
            value={per}
            onValueChange={(value) => {
              setPer(value as Period);
              set(limitText(amount, value as Period));
            }}
          />
        </div>
        {per === "month" && Number(amount) > 0 && (
          <p className="-mt-2 flex gap-2 text-[0.8125rem] text-dim">
            <Icon name="info" size={16} className="mt-px" />
            <span>
              Feeds like this count up to a week at a time, so the bar shows the week&apos;s share of the month: {feedDraft.week} {feedDraft.unit}.
            </span>
          </p>
        )}
        <Disclosure title="More options">
          <div className="flex flex-col gap-5">
            <Input
              label="Name on the small display"
              hint="Left empty, the name is used."
              className="uppercase placeholder:normal-case"
              maxLength={SHORT_MAX}
              autoComplete="off"
              value={feedDraft.short}
              onValueChange={(short) => set({ short })}
            />
            <Segmented
              label="List it with"
              options={[
                { value: "sub", label: "Subscriptions" },
                { value: "api", label: "API spend" },
              ]}
              value={feedDraft.group}
              onValueChange={(group) => set({ group })}
            />
            <fieldset>
              <legend className="mb-1 text-sm font-medium text-text">Limits</legend>
              <p className="mb-2 text-[0.8125rem] text-dim">What you log counts towards all three. They follow the limit above until you change them.</p>
              <div className="grid grid-cols-3 gap-3">
                {SLOTS.map(({ slot, label }) => (
                  <Input key={slot} label={label} mono inputMode="decimal" autoComplete="off" value={feedDraft[slot]} onValueChange={(value) => set({ [slot]: value })} />
                ))}
              </div>
            </fieldset>
          </div>
        </Disclosure>
        {failed && error && (
          <p role="alert" className="flex gap-2 text-crit">
            <Icon name="crit" size={18} className="mt-px" />
            {error}
          </p>
        )}
      </form>
    </Dialog>
  );
}
