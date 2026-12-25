"use client";

import type { ReactNode } from "react";
import { Disclosure } from "@/components/ui";
import { Code, Facts, JUMP, Name, Section, TextLink } from "./parts";

export type Symptom = { id: string; title: string; /** Extra words the search should find it by. */ also: string; body: ReactNode };

const FEEDS = <TextLink href="/config#feeds">Settings, Feeds</TextLink>;

export const SYMPTOMS: Symptom[] = [
  {
    id: "no-match",
    title: "My number does not match the provider’s page",
    also: "wrong different percent left accuracy mismatch",
    body: (
      <Facts
        items={[
          <>Check left against used. This app shows how much is <b className="text-text">used</b>. 30% left there is 70% here.</>,
          "Check that both are the same limit. A plan can have a 5-hour, a weekly and a separate model limit, and each has its own number.",
          "Wait a few minutes. Readings are taken about every three minutes, and some providers count late.",
          "Check the account. The number belongs to the account signed in on the server, which may not be the one in your browser.",
          <>For a dollar feed, check the budget. The percent is measured against the amount you set in {FEEDS}.</>,
          "Still wrong, and the source is unofficial? The provider may have changed something. Trust the provider’s page.",
        ]}
      />
    ),
  },
  {
    id: "says-stale",
    title: "A feed says stale",
    also: "old dim out of date ! exclamation expired login key",
    body: (
      <>
        <p className="mb-3 max-w-prose text-dim">The provider has given no reading for ten minutes. The dashboard and {FEEDS} name the cause. The usual ones:</p>
        <Facts
          items={[
            <>The sign-in expired. On the server, start <Name>claude</Name> or <Name>codex</Name> once, or run <Name>grok login</Name>. The new sign-in is noticed by itself.</>,
            "A key was refused or replaced. Paste the new one in Settings. It is tried at once.",
            "The provider or your internet connection is down. Nothing to do: it is tried again after a few minutes, then less often, at least every 30 minutes unless the provider asks for a longer wait.",
          ]}
        />
      </>
    ),
  },
  {
    id: "link-down",
    title: "The CYD says LINK LOST or LINK DOWN",
    also: "http -1 401 403 offline disconnected wifi board esp32",
    body: (
      <>
        <p className="mb-3 max-w-prose text-dim">The board is on your Wi-Fi but cannot get readings from this server. Older firmware says LINK DOWN. Look at the small code on its screen, if there is one:</p>
        <dl className="mb-4 grid max-w-prose grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-dim">
          <dt><Name>http -1</Name></dt>
          <dd>The server did not answer. Check that it is running, that its address has not changed, and that its firewall allows port 43127.</dd>
          <dt><Name>http 401</Name></dt>
          <dd>The server has a device token and the board’s does not match.</dd>
          <dt><Name>http 403</Name></dt>
          <dd>The server refused the name it was called by. Use its IP address, or add the name to <Name>ALLOWED_HOSTS</Name>.</dd>
        </dl>
        <p className="mb-2 max-w-prose text-dim">To test from another computer, open this address there with your server’s IP address. It should show text starting with a curly bracket.</p>
        <Code label="Copy address">http://192.168.1.80:43127/api/device</Code>
        <p className="mt-3 max-w-prose text-dim">To change the address saved in the board, hold BOOT for 10 seconds and set it up again. Giving the server a fixed address in your router avoids this.</p>
      </>
    ),
  },
  {
    id: "says-waiting",
    title: "A feed says waiting, or shows dashes",
    also: "-- no reading empty first",
    body: <p className="max-w-prose text-dim">It is set up, but no reading has arrived yet. That takes a few minutes at most. If it stays, {FEEDS} shows what the provider answered.</p>,
  },
  {
    id: "feed-missing",
    title: "A feed is missing from a display",
    also: "hidden not shown api page roster",
    body: (
      <Facts
        items={[
          "It is not connected. Feeds without a key or sign-in are left out rather than shown empty.",
          "It is switched off.",
          <>It is an API feed, and those are set to stay off the screens in <TextLink href="/config#display">Settings, Display</TextLink>.</>,
        ]}
      />
    ),
  },
  {
    id: "went-dark",
    title: "A display is dark, or the phone goes to sleep",
    also: "black screen off quiet hours wake lock brightness",
    body: (
      <Facts
        items={[
          <>Quiet hours may be on. They follow the server’s clock. See <TextLink href="/config#display">Settings, Display</TextLink>. Tapping the CYD wakes it for 30 seconds.</>,
          "Over plain http a browser cannot keep a phone awake. Set a long screen timeout on the phone.",
          "The phone display says LOCKED when the server has a device token. Sign in on that phone’s browser once.",
        ]}
      />
    ),
  },
  {
    id: "made-up",
    title: "The numbers look made up",
    also: "demo fake showreel",
    body: <p className="max-w-prose text-dim">Demo mode is on. The displays say DEMO. Switch it off in <TextLink href="/config#display">Settings, Display</TextLink>. Collecting starts again at once.</p>,
  },
  {
    id: "no-alert",
    title: "I did not get an alert",
    also: "webhook telegram discord notification message",
    body: (
      <Facts
        items={[
          <>Use Send test in <TextLink href="/config#alerts">Settings, Alerts</TextLink>. It shows what the service answered. Recent alerts lists what was sent and what failed.</>,
          "Only the critical level sends a message at first. Switch on the high level if you want it earlier.",
          "Something must be asking the server for readings at the time, such as a display that is on.",
          "It may be waiting for quiet hours to end.",
        ]}
      />
    ),
  },
  {
    id: "agy-paused",
    title: "Antigravity is paused",
    also: "agy gemini stopped resume try again",
    body: (
      <p className="max-w-prose text-dim">
        agy gave an answer that was not its free usage report, so the app stopped asking. Start agy yourself and check that it is signed in. Then choose Try again in {FEEDS}, or run the reporter once with <Name>--resume</Name> if it is on another computer.
      </p>
    ),
  },
  {
    id: "forgot-password",
    title: "I forgot the password",
    also: "login locked out reset sign in setup code auth",
    body: (
      <>
        <p className="mb-3 max-w-prose text-dim">
          Stop the server, delete the password file on it, and start it again. Then open the page and choose a new password with the setup code the server prints. Your settings and keys are kept.
        </p>
        <Code>rm data/auth.json</Code>
        <p className="mt-3 max-w-prose text-dim">In Docker the file is <Name>/data/auth.json</Name>. On a phone it is <Name>~/usage-monitor-data/auth.json</Name>.</p>
      </>
    ),
  },
  {
    id: "name-refused",
    title: "The page opens by IP address but not by name",
    also: "403 host allowed hosts domain dns forbidden",
    body: (
      <p className="max-w-prose text-dim">
        The server only answers to IP addresses, <Name>localhost</Name>, Tailscale names and names you list. Add yours to <Name>ALLOWED_HOSTS</Name> in its environment and restart it.
      </p>
    ),
  },
];

export function Trouble() {
  return (
    <Section id="trouble" title="Something looks wrong" intro="Start from what you see.">
      <div className="flex flex-col gap-2">
        {SYMPTOMS.map(({ id, title, body }) => (
          <Disclosure key={id} id={id} title={title} className={JUMP}>{body}</Disclosure>
        ))}
      </div>
    </Section>
  );
}
