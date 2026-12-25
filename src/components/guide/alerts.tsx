"use client";

import { ButtonLink, Card, CardHeader } from "@/components/ui";
import { Facts, Section, Step, Steps } from "./parts";

export function Alerts() {
  return (
    <Section id="alerts" title="Alerts" intro="A message on your phone or in a chat when a plan is nearly used up, so you do not have to watch.">
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
        <Card>
          <Steps>
            <Step title="Say where they go">
              <p>Discord, Slack, ntfy, Google Chat, Telegram, or any address that accepts JSON. Up to three addresses, and Telegram as well.</p>
            </Step>
            <Step title="Send a test">
              <p>Send test shows what really happened, not just that it was sent.</p>
              <div><ButtonLink size="sm" icon="bell" href="/config#alerts">Open alert settings</ButtonLink></div>
            </Step>
            <Step title="Choose what is worth a message">
              <p>At first you hear when a feed turns critical and when it is back to normal. The rest is off: high usage, a reset, a feed that stopped reporting, and reminders.</p>
            </Step>
          </Steps>
        </Card>
        <Card>
          <CardHeader level={3} title="Good to know" />
          <Facts
            items={[
              "The marks are 70% for high and 90% for critical. Change them for each feed in Settings, Feeds.",
              "The server only checks for changes while something asks it for readings: a display, an open dashboard or an uptime monitor. With nothing open, no alert is sent.",
              "Dimmed feeds and stale readings never raise a usage alert. Demo mode pauses all alerts.",
              "One feed sends at most one critical alert an hour, besides reminders you switch on.",
              "Alerts can wait until quiet hours end. You then get one summary.",
              "Notifications in this browser only work while a tab is open, over https or on this computer.",
            ]}
          />
        </Card>
      </div>
    </Section>
  );
}
