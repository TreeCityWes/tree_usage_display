"use client";

import { useState } from "react";
import { Button, ColorInput, Dialog, InfoTip, Input, Segmented, Switch } from "@/components/ui";
import { LABEL_MAX } from "@/lib/backup";
import type { WindowKey } from "@/lib/types";
import { guideFor } from "../providers";
import type { ConfigFeed } from "../types";
import { useConfig } from "../use-config";
import { Connection } from "./connection";
import { useFeeds } from "./context";
import { DeviceName } from "./device-name";
import { ManualUsage } from "./manual-usage";
import { ThresholdSlider } from "./threshold-slider";

/**
 * Text that saves while it is typed. What is on screen stays the typed text, so
 * a save that answers halfway through a word cannot take letters away; an empty
 * box goes back to the stored name when it is left.
 */
function useTyped(stored: string, save: (value: string) => void) {
  const [typed, setTyped] = useState<string | null>(null);
  return {
    value: typed ?? stored,
    onValueChange: (value: string) => {
      setTyped(value);
      if (value.trim()) save(value);
    },
    onBlur: () => setTyped(null),
  };
}

function LimitInput({ feed, slot, label, info, hint }: { feed: ConfigFeed; slot: WindowKey; label: string; info?: string; hint?: string }) {
  const { commitLimit, limitDrafts, setLimitDrafts } = useConfig();
  const key = `${feed.id}:${slot}`;
  const draft = limitDrafts[key];
  const bad = draft !== undefined && !(Number(draft) > 0);
  return (
    <Input
      label={label}
      info={info}
      hint={hint}
      error={bad ? "Use a number above 0." : undefined}
      mono
      inputMode="decimal"
      autoComplete="off"
      suffix={feed.unit === "usd" ? "USD" : feed.unit}
      className="pr-20"
      value={draft ?? String(feed.limits[slot])}
      onValueChange={(value) => setLimitDrafts((prev) => ({ ...prev, [key]: value }))}
      onBlur={() => void commitLimit(feed, slot)}
      onKeyDown={(event) => {
        if (event.key === "Enter") void commitLimit(feed, slot);
      }}
    />
  );
}

const PERIODS = [
  { slot: "hour", label: "Per hour" },
  { slot: "day", label: "Per day" },
  { slot: "week", label: "Per week" },
] as const;

/** The dollar amounts a feed is measured against. */
function Budget({ feed }: { feed: ConfigFeed }) {
  if (feed.source === "manual") {
    return (
      <fieldset className="min-w-0">
        <legend className="mb-1.5 flex items-center gap-1.5 text-sm font-medium text-text">
          Limits
          <InfoTip label="About limits">What you log counts towards all three. The feed shows the one that is fullest.</InfoTip>
        </legend>
        <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-1 xl:grid-cols-3">
          {PERIODS.map(({ slot, label }) => (
            <LimitInput key={slot} feed={feed} slot={slot} label={label} />
          ))}
        </div>
      </fieldset>
    );
  }
  if (feed.unit !== "usd") return null;
  const spend = feed.source === "openai" || feed.source === "anthropic";
  return (
    <div className="grid max-w-md gap-3 sm:grid-cols-2">
      {spend && <LimitInput feed={feed} slot="day" label="Budget per day" />}
      <LimitInput
        feed={feed}
        slot="week"
        label={spend || feed.source === "copilot" ? "Budget per month" : "Full balance"}
        info={
          spend || feed.source === "copilot"
            ? "The bar is full at this amount. It is only a mark for the bar: nothing is blocked when you pass it."
            : "The bar is empty while this much is left, and full when nothing is. Set it to what you usually top up to."
        }
        hint={feed.source === "copilot" ? "$15 for Pro, $70 for Pro+, $200 for Max." : undefined}
      />
    </div>
  );
}

/** Everything about one feed, under its row. */
export function FeedEditor({ feed, configured, onMove, place }: {
  feed: ConfigFeed;
  configured: boolean;
  onMove: (step: -1 | 1) => void;
  /** Position among the feeds it can trade places with, from 0. */
  place: { at: number; of: number };
}) {
  const { busy, deleteFeed, onFeed } = useConfig();
  const { readings, refresh, setOpenId } = useFeeds();
  const [deleting, setDeleting] = useState(false);
  const manual = feed.source === "manual";
  const guide = guideFor(feed.source);
  const snapshot = readings?.feeds.get(feed.id);
  const reading = snapshot && Object.values(snapshot.windows).some((w) => w.metered && !w.idle) ? snapshot.worstPct : null;
  const label = useTyped(feed.label, (value) => onFeed(feed.id, { label: value }));
  const short = useTyped(feed.short, (value) => onFeed(feed.id, { short: value }));

  return (
    <div className="border-t border-line px-4 py-5 sm:px-5">
      <div className="grid gap-x-10 gap-y-6 lg:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-6">
          <Input label="Name" maxLength={LABEL_MAX} autoComplete="off" {...label} />
          <DeviceName feed={feed} device={readings?.device ?? null} {...short} />
          <Switch
            label="Show it dimmed"
            hint="Still listed, but grey, last in its group and left out of alerts. For something you only want to glance at."
            checked={feed.ghost}
            onCheckedChange={(ghost) => onFeed(feed.id, { ghost })}
          />
        </div>
        <div className="flex min-w-0 flex-col gap-6">
          <ThresholdSlider feed={feed} reading={reading} />
          <Budget feed={feed} />
          <ColorInput label="Colour" hint="Marks this feed in lists and charts." value={feed.color} onValueChange={(color) => onFeed(feed.id, { color })} />
          {manual && (
            <Segmented
              label="List it with"
              hint="API spend can be kept off the small display and the phone, in Display settings."
              options={[
                { value: "sub", label: "Subscriptions" },
                { value: "api", label: "API spend" },
              ]}
              value={feed.group}
              onValueChange={(group) => onFeed(feed.id, { group })}
            />
          )}
        </div>
      </div>

      <div className="mt-6 border-t border-line pt-5">
        {manual ? <ManualUsage feed={feed} /> : guide && <Connection feed={feed} guide={guide} configured={configured} />}
      </div>

      <div className="mt-6 flex flex-wrap items-center gap-2 border-t border-line pt-4">
        {/* aria-disabled, not disabled: a button that goes dead under the finger would lose the focus. */}
        <Button size="sm" icon="chevron-up" aria-disabled={place.at === 0} className="aria-disabled:opacity-50" onClick={() => place.at > 0 && onMove(-1)}>
          Move up
        </Button>
        <Button size="sm" icon="chevron-down" aria-disabled={place.at === place.of - 1} className="aria-disabled:opacity-50" onClick={() => place.at < place.of - 1 && onMove(1)}>
          Move down
        </Button>
        {manual && (
          <Button size="sm" variant="quiet" icon="trash" className="ml-auto" onClick={() => setDeleting(true)}>
            Delete
          </Button>
        )}
      </div>

      <Dialog
        open={deleting}
        onClose={() => setDeleting(false)}
        dismissible={!busy}
        title={`Delete ${feed.label}?`}
        description="The feed and its current count are removed. Scripts that still log to it get an error. This cannot be undone."
        footer={
          <>
            <Button data-autofocus disabled={busy} onClick={() => setDeleting(false)}>
              Keep it
            </Button>
            <Button
              variant="danger"
              busy={busy}
              onClick={() => {
                void deleteFeed(feed).then(() => {
                  setDeleting(false);
                  setOpenId(null);
                  void refresh();
                });
              }}
            >
              Delete
            </Button>
          </>
        }
      />
    </div>
  );
}
