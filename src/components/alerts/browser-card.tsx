"use client";

import { useState } from "react";
import { Button, Card, CardHeader, Icon, Switch } from "@/components/ui";
import { setBrowserAlerts, showSampleAlert, useBrowserAlertState, type BrowserAlertState } from "./browser-alerts";

const WHY: Record<Exclude<BrowserAlertState, "on" | "off">, string> = {
  insecure:
    "Browsers only allow notifications on pages opened over https, or on the server itself at localhost. This page was opened over plain http, so it cannot ask. Opening it through Tailscale or another https address makes this available; a phone app such as ntfy works either way.",
  blocked: "Notifications from this page are blocked in the browser. Allow them in its site settings, usually behind the icon beside the address, then come back here.",
  missing: "This browser cannot show notifications from an open page. Use ntfy or another destination above for alerts on this device.",
};

/** The opt-in for notifications from an open tab, or a plain reason why this browser cannot. */
export function BrowserCard() {
  const state = useBrowserAlertState();
  const [asking, setAsking] = useState(false);
  if (state === null) return null;
  const able = state === "on" || state === "off";

  const change = async (on: boolean) => {
    setAsking(true);
    await setBrowserAlerts(on);
    setAsking(false);
  };

  return (
    <Card aria-labelledby="alerts-browser">
      <CardHeader id="alerts-browser" title="Notifications in this browser" description="The same alerts, shown while a tab of this site is open. They work without a destination above." />
      {able ? (
        <>
          <Switch
            label="Show notifications"
            hint={asking ? "Your browser is asking for permission." : "Only for this browser. Closing every tab stops them."}
            checked={state === "on"}
            disabled={asking}
            onCheckedChange={(on) => void change(on)}
          />
          {state === "on" && (
            <Button size="sm" className="mt-3" onClick={() => showSampleAlert()}>
              Show a sample
            </Button>
          )}
        </>
      ) : (
        <p className="flex max-w-prose gap-2 text-sm text-text">
          <Icon name="info" size={18} className="mt-0.5 text-dim" />
          <span>{WHY[state]}</span>
        </p>
      )}
    </Card>
  );
}
