"use client";

import type { ReactNode } from "react";
import { CopyButton, Disclosure, Icon, Tabs } from "@/components/ui";
import { boardTarget } from "@/lib/reach";
import { useState } from "react";
import { useConfig } from "./use-config";
import { useServer } from "./use-server";

function Command({ children }: { children: string }) {
  return (
    <div className="mt-2 flex items-center gap-2 rounded-sm border border-edge bg-well py-1 pr-1 pl-3">
      <code className="t-num min-w-0 flex-1 text-sm break-words text-text">{children}</code>
      <CopyButton value={children} label="Copy command" iconOnly />
    </div>
  );
}

/** One field of the display's own setup page, named as it is there. */
function Entry({ name, value, note, copy = true }: { name: string; value: string; note?: string; copy?: boolean }) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 py-2 sm:grid-cols-[11rem_minmax(0,1fr)_auto]">
      <dt className="text-sm text-dim max-sm:col-span-2">{name}</dt>
      <dd className="min-w-0 text-sm text-text">
        <span className={copy ? "t-num text-base break-all" : undefined}>{value}</span>
        {note && <span className="block text-[0.8125rem] text-dim">{note}</span>}
      </dd>
      <dd className="grid size-10 place-items-center">{copy && <CopyButton value={value} label={`Copy ${name.toLowerCase()}`} iconOnly />}</dd>
    </div>
  );
}

function Step({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <li className="relative pb-7 pl-12 last:pb-0 before:absolute before:top-9 before:bottom-1 before:left-4 before:w-px before:bg-line last:before:hidden">
      <span aria-hidden="true" className="t-num absolute top-0 left-0 grid size-8 place-items-center rounded-full border border-edge bg-well text-base text-text">
        {n}
      </span>
      <h3 className="pt-1 font-heading text-base font-semibold text-text">{title}</h3>
      <div className="mt-1 text-sm text-dim [&_p+p]:mt-2">{children}</div>
    </li>
  );
}

const Strong = ({ children }: { children: ReactNode }) => <strong className="font-semibold text-text">{children}</strong>;

/** From a new board in a box to a display on the desk. The steps and names match the board's own setup page. */
export function SetupGuide() {
  const { origin } = useConfig();
  const { info } = useServer();
  const [way, setWay] = useState("command");
  const target = boardTarget(origin, info);
  const hold = (
    <p className="mt-3 flex gap-2 text-text">
      <Icon name="info" size={18} className="mt-px" />
      <span>
        When it says “Connecting”, hold <Strong>BOOT</Strong>, tap <Strong>RST</Strong>, and keep holding BOOT until it says “Connected”.
      </span>
    </p>
  );
  return (
    <>
      <ol>
        <Step n={1} title="Put the software on it">
          <p>
            Get a <Strong>USB-C ESP32-2432S029</Strong> board, often sold as a “Cheap Yellow Display”, and connect it with a cable that carries data.
          </p>
          <Tabs
            label="Ways to install"
            className="mt-2"
            value={way}
            onValueChange={setWay}
            items={[
              {
                id: "command",
                label: "With one command",
                content: (
                  <>
                    <p>In the project folder on the computer the board is plugged into:</p>
                    <Command>npm run flash</Command>
                    {hold}
                  </>
                ),
              },
              {
                id: "browser",
                label: "From a browser",
                content: (
                  <>
                    <p>Make the install page, then open it in Chrome or Edge and press “Connect &amp; install”:</p>
                    <Command>npm run firmware:bundle && npm run flasher:site && npx serve dist/flasher-site</Command>
                    {hold}
                  </>
                ),
              },
            ]}
          />
        </Step>
        <Step n={2} title="Join its Wi-Fi with your phone">
          <p>
            The board restarts and shows a network named <Strong>USAGE-MONITOR-XXXX</Strong> and its password. Join it. A setup page opens by itself.
          </p>
          <p>If no page opens, go to this address while still on that network:</p>
          <Command>http://192.168.4.1</Command>
        </Step>
        <Step n={3} title="Fill in the setup page">
          <p>Pick your home Wi-Fi (it must be a 2.4 GHz network) and type its password. Then copy these:</p>
          {target ? (
            <dl className="mt-3 divide-y divide-line border-y border-line">
              <Entry name="Server host" value={target.host} />
              <Entry name="Port" value={target.port} />
              <Entry name="Path" value={target.path} />
              <Entry name="Poll over HTTPS" value={target.https ? "Tick it" : "Leave it off"} copy={false} />
              {info?.needsToken && <Entry name="Device token" value="The DEVICE_TOKEN from this server's settings file" copy={false} />}
              <Entry name="OTA update password" value="Make one up, 8 to 32 characters" note="Write it down. You need it to update the display over Wi-Fi." copy={false} />
            </dl>
          ) : (
            <p className="mt-3 flex gap-2 text-text">
              <Icon name="warn" size={18} className="mt-px text-warn" />
              <span>
                For “Server host”, use this computer&apos;s address on your home network, such as 192.168.1.20. The display cannot use the address this page is open on. The path is <span className="t-num">/api/device</span>.
              </span>
            </p>
          )}
        </Step>
        <Step n={4} title="Save, and look for it here">
          <p>
            Press “Save &amp; reboot”. The board joins your Wi-Fi and shows your readings. Within a minute it appears under <Strong>Your displays</Strong> at the top of this page.
          </p>
        </Step>
      </ol>
      <Disclosure title="It does not work" className="mt-6 bg-well">
        <dl className="flex flex-col gap-4 text-dim [&_dt]:font-semibold [&_dt]:text-text">
          <div>
            <dt>The screen says “wifi join failed”</dt>
            <dd>The password is wrong, or the network is 5 GHz only. The setup page opens again with your server details kept.</dd>
          </div>
          <div>
            <dt>The screen says “LINK LOST” or stays on “STARTING”</dt>
            <dd>It is on the Wi-Fi but cannot reach this server. Tap the bottom strip of the screen to read the cause. Check the host and port, and that the server&apos;s firewall lets your home network in.</dd>
          </div>
          <div>
            <dt>You want to start over</dt>
            <dd>Hold BOOT for ten seconds. The board forgets everything and shows its setup network again. Do this before you give one away, too.</dd>
          </div>
        </dl>
      </Disclosure>
    </>
  );
}
