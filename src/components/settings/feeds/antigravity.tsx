"use client";

import { useCallback, useState, type RefObject } from "react";
import { FixSteps } from "@/components/health";
import { Card, CardHeader, Icon, type IconName, Segmented, Switch } from "@/components/ui";
import { guideFor } from "../providers";
import { ReportersPanel } from "../reporters-panel";
import { useConfig } from "../use-config";
import { TrustNotes } from "./connection";
import { useFeeds } from "./context";

const FLAG = "ANTIGRAVITY_USAGE";
type Where = "here" | "elsewhere";

const WAYS: { value: Where; label: string; icon: IconName }[] = [
  { value: "here", label: "This server", icon: "nodes" },
  { value: "elsewhere", label: "Another computer", icon: "screen" },
];

/**
 * Antigravity's limits can only be read where Google's agy is signed in, which is
 * often not the server. Both ways are offered side by side, and the panel below
 * lists every place that is read now.
 */
export function Antigravity({ heading }: { heading: RefObject<HTMLDivElement | null> }) {
  const { busy, config, feeds, missingSources, reload, restoreProvider, saveConfig, saveSecret } = useConfig();
  const { check, checking, refresh } = useFeeds();
  const status = config?.secrets[FLAG];
  const on = status?.set === true;
  const fromEnv = status?.source === "env";
  const [picked, setPicked] = useState<Where | null>(null);
  const where = picked ?? (on ? "here" : "elsewhere");
  const guide = guideFor("antigravity")!;
  // The panel loads itself; a new key makes it load again right after the switch.
  const [round, setRound] = useState(0);

  const changed = useCallback(() => {
    void reload();
    void refresh();
  }, [reload, refresh]);

  const enableFeeds = async () => {
    for (const source of guide.sources) if (missingSources.includes(source)) await restoreProvider(source);
    const off = feeds.filter((feed) => (guide.sources as string[]).includes(feed.source) && !feed.enabled);
    if (off.length > 0) await saveConfig({ feeds: off.map(({ id }) => ({ id, enabled: true })) });
  };
  const toggle = async (next: boolean) => {
    if (!(await saveSecret(FLAG, next ? "1" : ""))) return;
    if (next) {
      await enableFeeds();
      await check("antigravity");
    }
    changed();
    setRound((n) => n + 1);
  };

  return (
    <div ref={heading} tabIndex={-1} aria-label="Antigravity" role="group" className="flex scroll-mt-16 flex-col gap-4 rounded-md">
      <Card>
        <CardHeader title="Antigravity" description="Two feeds: the Gemini models, and the Claude and GPT models. Where is Google's agy command signed in?" icon="lift" />
        <Segmented label="Where agy runs" hideLabel options={WAYS} value={where} onValueChange={setPicked} className="mb-4" />
        {where === "here" ? (
          <div className="flex flex-col gap-4">
            <FixSteps
              steps={[
                { text: "Install Google's agy command on the computer that runs this server." },
                { text: "Start it there once and sign in with the account that has the plan:", command: "agy" },
                { text: "Turn on the switch." },
              ]}
            />
            <div className="rounded-sm border border-line bg-well px-4 py-3">
              <Switch
                label="Run agy on this server"
                hint={
                  fromEnv
                    ? `Set in the server's environment as ${FLAG}. Change it there, then restart the server.`
                    : checking === "antigravity"
                      ? "Asking agy for your limits…"
                      : "It asks agy for /usage every few minutes, which uses none of your limits."
                }
                checked={on}
                disabled={busy || fromEnv || checking !== null}
                onCheckedChange={(next) => void toggle(next)}
              />
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-3 text-sm">
            <p className="flex max-w-prose gap-2.5 text-text">
              <Icon name="screen" className="text-dim" />
              <span>
                A small script on that computer asks agy for your limits every five minutes and sends only those numbers here. Your Google login never leaves it.
              </span>
            </p>
            <p className="max-w-prose text-dim">Choose Add a computer below. You get one command to paste there, for Windows, macOS or Linux.</p>
          </div>
        )}
        <div className="mt-5 border-t border-line pt-4">
          <TrustNotes guide={guide} />
        </div>
      </Card>
      <ReportersPanel key={round} onChange={changed} />
    </div>
  );
}
