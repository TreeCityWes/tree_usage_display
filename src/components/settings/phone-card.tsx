"use client";

import { useState } from "react";
import { ButtonLink, Card, CardHeader, CopyButton, Icon, Input, Segmented } from "@/components/ui";
import { isLoopback, phoneOrigins, toOrigin } from "@/lib/reach";
import { QrCode } from "./qr-code";
import { useConfig } from "./use-config";
import { useServer } from "./use-server";

/** A code to scan and a link to copy, for opening the full-screen display on a phone or tablet. */
export function PhoneCard() {
  const { origin } = useConfig();
  const { info } = useServer();
  const [typed, setTyped] = useState("");
  const [picked, setPicked] = useState<string | null>(null);

  const local = isLoopback(origin);
  const offered = phoneOrigins(origin, info);
  const own = typed ? toOrigin(typed, info?.port ?? null) : null;
  const wrong = typed !== "" && (own === null || isLoopback(own));
  const base = own && !wrong ? own : picked && offered.includes(picked) ? picked : offered[0];
  const url = base && !wrong ? `${base}/display` : null;
  const kindOf = (o: string) => info?.addresses.find((a) => o.includes(`//${a.address}`))?.kind;

  return (
    <Card>
      <CardHeader title="Open it on a phone" description="Any old phone or tablet makes a good display. Scan the code with its camera, then tap the screen for “Full screen”." icon="phone" />
      <div className="grid items-start gap-6 sm:grid-cols-[13rem_minmax(0,1fr)]">
        <div className="mx-auto w-full max-w-52">
          {url ? (
            <QrCode text={url} label={`QR code for ${url}`} className="w-full" />
          ) : (
            <div className="grid aspect-square w-full place-items-center rounded-md border border-dashed border-edge bg-well p-4 text-center text-sm text-dim">
              {wrong ? "The code appears once the address is right." : local ? "Type this computer's address to get a code." : "Loading"}
            </div>
          )}
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          {url && (
            <div>
              <p className="text-sm font-medium text-text">Address</p>
              <div className="mt-1.5 flex items-center gap-2 rounded-sm border border-edge bg-well py-1 pr-1 pl-3">
                <code className="t-num min-w-0 flex-1 text-base break-all text-text">{url}</code>
                <CopyButton value={url} label="Copy address" iconOnly />
              </div>
            </div>
          )}
          {local ? (
            <>
              <p className="flex gap-2 rounded-md border border-warn/60 bg-soft-warn p-3 text-sm text-text">
                <Icon name="warn" size={18} className="mt-px text-warn" />
                <span>
                  You opened this page as <span className="t-num">{new URL(origin).host}</span>, an address that only works on this computer.
                  {offered.length > 0 ? " The code uses the server's network address instead." : " A phone needs the server's network address."}
                </span>
              </p>
              {offered.length > 1 && !own && (
                <Segmented
                  label="Which network is the phone on?"
                  options={offered.slice(0, 3).map((o) => ({ value: o, label: kindOf(o) === "tailnet" ? "Tailscale" : offered.filter((x) => kindOf(x) === "lan").length > 1 ? new URL(o).hostname : "Home Wi-Fi" }))}
                  value={base ?? offered[0]}
                  onValueChange={setPicked}
                />
              )}
              <Input
                label="Another address"
                placeholder="192.168.1.20"
                value={typed}
                onValueChange={setTyped}
                autoCapitalize="none"
                autoComplete="off"
                spellCheck={false}
                mono
                hint="If the phone cannot open the code, type the computer's address from its network settings."
                error={wrong ? (own ? "That address also means “this same device”. Use one like 192.168.1.20." : "That is not a whole address. Use one like 192.168.1.20.") : undefined}
              />
            </>
          ) : (
            <p className="text-sm text-dim">The phone must be on the same network as the server{origin.includes(".ts.net") ? ", with Tailscale switched on" : ""}.</p>
          )}
          {info?.needsToken && <p className="text-sm text-dim">This server asks for a sign-in: enter the admin password once on the phone.</p>}
          <ButtonLink href="/display" target="_blank" icon="screen" className="self-start">
            Open it here
          </ButtonLink>
        </div>
      </div>
    </Card>
  );
}
