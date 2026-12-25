"use client";

import { Dialog, Switch } from "@/components/ui";

const KEYS: { keys: string[]; what: string }[] = [
  { keys: ["R"], what: "Check every provider now" },
  { keys: ["J", "K"], what: "Next or previous feed. In a feed's details, step to the next one" },
  { keys: ["Enter"], what: "Open the feed you are on" },
  { keys: ["1", "2", "3"], what: "Sort by your order, most urgent, next reset" },
  { keys: ["D"], what: "Switch between comfortable and compact" },
  { keys: ["P"], what: "Show or hide the device preview" },
  { keys: ["N"], what: "Next page on the device preview" },
  { keys: ["O"], what: "Open the full-screen display" },
  { keys: ["Esc"], what: "Close what is open" },
  { keys: ["?"], what: "Show this list" },
];

export function HelpSheet({ open, onClose, enabled, onEnabled }: { open: boolean; onClose: () => void; enabled: boolean; onEnabled: (on: boolean) => void }) {
  return (
    <Dialog open={open} onClose={onClose} title="Keyboard shortcuts" size="md">
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-5 gap-y-2.5">
        {KEYS.map(({ keys, what }) => (
          <div key={what} className="contents">
            <dt className="flex gap-1">
              {keys.map((key) => (
                <kbd key={key} className="t-num grid h-7 min-w-7 place-items-center rounded-sm border border-edge bg-well px-1.5 text-sm text-text">{key}</kbd>
              ))}
            </dt>
            <dd className="text-sm text-text">{what}</dd>
          </div>
        ))}
      </dl>
      <div className="mt-5 border-t border-line pt-4">
        <Switch label="Use single-key shortcuts" hint="Turn this off if they get in the way of voice control or another tool." checked={enabled} onCheckedChange={onEnabled} />
      </div>
    </Dialog>
  );
}
