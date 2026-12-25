"use client";

import type { ReactNode } from "react";
import { ButtonLink, Card, Disclosure, Icon, type IconName } from "@/components/ui";
import { isLoopback } from "@/lib/reporter-commands";
import { cn } from "@/lib/utils";
import { Code, Facts, JUMP, Name, Section, Step, Steps, TextLink } from "./parts";

function Display({ id, icon, title, use, action, setup, children }: {
  id: string;
  icon: IconName;
  title: string;
  use: string;
  action: ReactNode;
  setup: string;
  children: ReactNode;
}) {
  return (
    <Card as="article" id={id} data-display="" tabIndex={-1} className={cn("flex flex-col gap-4 outline-none", JUMP)}>
      <div className="flex flex-wrap items-start gap-x-4 gap-y-3">
        <Icon name={icon} size={28} className="mt-0.5 text-accent" />
        <div className="min-w-0 flex-1 basis-60">
          <h3 className="font-heading text-xl font-semibold text-text">{title}</h3>
          <p className="mt-1 max-w-prose text-sm text-pretty text-dim">{use}</p>
        </div>
        {action}
      </div>
      <Disclosure title={setup} className="bg-well">{children}</Disclosure>
    </Card>
  );
}

/** Shown when this page was opened at an address other devices cannot use. */
function LocalNote({ origin }: { origin: string }) {
  if (!isLoopback(origin)) return null;
  const port = new URL(origin).port;
  return (
    <p>
      You opened this page as <Name>{new URL(origin).hostname}</Name>, which only works on this computer. From another device, use this computer’s network address, such as{" "}
      <Name>{`http://192.168.1.80${port ? `:${port}` : ""}`}</Name>.
    </p>
  );
}

export function Displays() {
  const origin = window.location.origin;
  const { hostname, port } = window.location;
  return (
    <Section id="displays" title="Which display to use" intro="All of them show the same readings from this server. Use as many as you like at once.">
      <Display
        id="dashboard"
        icon="gauge"
        title="Dashboard"
        use="For looking closely: every feed with its limits, resets and problems. It needs the password. Insights adds history and which plan to use next."
        action={<ButtonLink href="/">Open the dashboard</ButtonLink>}
        setup="Open it on another computer"
      >
        <Steps>
          <Step title="Open this address in a browser there">
            <Code label="Copy address">{origin}</Code>
            <LocalNote origin={origin} />
          </Step>
          <Step title="Sign in with the same password">
            <p>Away from home, use a private network such as Tailscale. Do not open the port to the internet.</p>
          </Step>
        </Steps>
      </Display>

      <Display
        id="phone"
        icon="phone"
        title="Phone or tablet"
        use="For a spare phone on a stand: full screen, in the look you choose, with no password. It shows only a dim clock and the most urgent plan during quiet hours."
        action={<ButtonLink href="/display">Open the phone display</ButtonLink>}
        setup="Set up a phone"
      >
        <Steps>
          <Step title="Open this address on the phone">
            <Code label="Copy address">{`${origin}/display`}</Code>
            <LocalNote origin={origin} />
          </Step>
          <Step title="Add it to the home screen">
            <p>In Chrome’s menu, choose Add to Home screen. The icon opens it full screen.</p>
          </Step>
          <Step title="Keep the screen on">
            <p>
              Tap the display for its buttons. Browsers allow Stay awake only over https or on the phone itself. Over plain http, set a long screen timeout on the phone instead.
            </p>
          </Step>
        </Steps>
        <p className="mt-4 max-w-prose text-dim">
          An old Android phone can also run the whole server. See <Name>docs/phone.md</Name> in the project.
        </p>
      </Display>

      <Display
        id="cyd"
        icon="chip"
        title="The small desk display (CYD)"
        use="For always seeing your limits without opening anything. CYD is short for Cheap Yellow Display, a ready-made touch screen board. This app needs the USB-C version, ESP32-2432S029."
        action={<ButtonLink href="/config#device">Device settings</ButtonLink>}
        setup="Set up a CYD"
      >
        <Steps>
          <Step title="Install the firmware over USB">
            <p>
              In the project folder on a computer with Python and Node.js. Use a USB cable that carries data. The last command tells you when to hold BOOT.
            </p>
            <Code>{`python -m pip install platformio "esptool>=5,<6"\nnpm run firmware:bundle\nnpm run flash`}</Code>
          </Step>
          <Step title="Join its Wi-Fi network">
            <p>
              The screen shows a network named <Name>USAGE-MONITOR-XXXX</Name> and its password. Join it with your phone. If no page opens, go to <Name>http://192.168.4.1</Name>.
            </p>
          </Step>
          <Step title="Enter your Wi-Fi and this server">
            <p>Choose a 2.4 GHz network. The board cannot use 5 GHz.</p>
            <dl className="grid grid-cols-[auto_minmax(0,1fr)] items-baseline gap-x-4 gap-y-1.5">
              <dt>Host</dt>
              <dd>{isLoopback(origin) ? "this computer’s network address, such as 192.168.1.80" : <Name>{hostname}</Name>}</dd>
              <dt>Port</dt>
              <dd><Name>{port || (origin.startsWith("https") ? "443" : "80")}</Name></dd>
              <dt>Path</dt>
              <dd><Name>/api/device</Name></dd>
            </dl>
            {origin.startsWith("https") && <p>Tick HTTPS as well.</p>}
            <p>Set an update password too. With it, later firmware can be sent over Wi-Fi from Settings.</p>
          </Step>
        </Steps>
        <div className="mt-5 border-t border-line pt-4">
          <h4 className="mb-2 text-sm font-semibold text-text">Using it</h4>
          <Facts
            items={[
              "Tap the screen to step through the feeds and back to the overview.",
              "Press BOOT for the next page. Hold it for about a second to turn pages automatically.",
              "Hold BOOT for 10 seconds to erase its settings and start again.",
              "Its light follows the worst level: the theme’s colour, then amber, then red. A slow amber blink means it lost the server.",
            ]}
          />
        </div>
      </Display>

      <Display
        id="overlay"
        icon="screen"
        title="Stream overlay"
        use="For showing your limits on a stream or recording. It is see-through and never shows dollar amounts. It needs OBS 31 or newer."
        action={<ButtonLink href="/overlay/studio">Open overlay studio</ButtonLink>}
        setup="Add it to OBS"
      >
        <Steps>
          <Step title="Pick a layout in the studio">
            <p>It shows the overlay over sample pictures, so you can check it is readable.</p>
          </Step>
          <Step title="Add a Browser source in OBS">
            <p>Paste the address, width and height from the studio.</p>
          </Step>
        </Steps>
        <p className="mt-4 max-w-prose text-dim">
          If this server has a device token, put it in the source’s Custom CSS, as the studio shows. Never put a password there. OBS stores it as plain text.
        </p>
      </Display>

      <p className="max-w-prose text-sm text-dim">
        Colours, faces and quiet hours for all displays are in <TextLink href="/config#appearance">Settings, Appearance</TextLink> and <TextLink href="/config#display">Display</TextLink>.
      </p>
    </Section>
  );
}
