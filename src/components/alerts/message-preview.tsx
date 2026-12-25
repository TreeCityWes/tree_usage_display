"use client";

import { useState, type ReactNode } from "react";
import { useConfig } from "@/components/settings/use-config";
import { Card, CardHeader, Select } from "@/components/ui";
import {
  APP_NAME,
  bodyLines,
  composeAlert,
  composeSummary,
  messageText,
  SERVICE_NAMES,
  webhookRequest,
  type AlertEvent,
  type AlertKind,
  type AlertMessage,
  type AlertService,
} from "@/lib/alert-message";
import { cn } from "@/lib/utils";

const MIN = 60_000;
const HOUR = 60 * MIN;
type Sample = AlertKind | "several" | "summary";

const SAMPLES: { value: Sample; label: string }[] = [
  { value: "crit", label: "Critical" },
  { value: "recover", label: "Back to normal" },
  { value: "reset", label: "Limit reset" },
  { value: "warn", label: "Warning" },
  { value: "stale", label: "No readings" },
  { value: "reminder", label: "Still critical" },
  { value: "several", label: "Several at once" },
  { value: "summary", label: "Quiet hours summary" },
];
const SERVICES = (Object.keys(SERVICE_NAMES) as AlertService[]).map((value) => ({ value, label: SERVICE_NAMES[value] }));

type Subject = { id: string; label: string; warnAt: number; critAt: number };

function sampleEvent(kind: AlertKind, { id, label, warnAt, critAt }: Subject, at: number, code = "5H"): AlertEvent {
  const base = { kind, feedId: id, label, at, code, resetAt: at + (code === "W" ? 52 : 2) * HOUR + 10 * MIN };
  switch (kind) {
    case "crit":
      return { ...base, pct: Math.min(100, critAt + 2) };
    case "reminder":
      return { ...base, pct: Math.min(100, critAt + 5) };
    case "warn":
      return { ...base, pct: warnAt };
    case "recover":
      return { ...base, pct: 12 };
    case "reset":
      return { ...base, was: 84, pct: 0, resetAt: at + 5 * HOUR };
    case "stale":
      return { kind, feedId: id, label, at, lastOkAt: at - 12 * MIN, reason: "The sign-in has expired. Sign in again on the server" };
  }
}

/** Made with the functions the server sends with, about the user's own feeds. */
export function MessagePreview({ service: detected }: { service?: AlertService }) {
  const { config, feeds } = useConfig();
  const [sample, setSample] = useState<Sample>("crit");
  const [picked, setPicked] = useState<AlertService | null>(null);
  const [now] = useState(() => Date.now());
  const service = picked ?? detected ?? "ntfy";
  const h12 = config?.clock?.h12 === true;

  const shown = feeds.filter((f) => f.enabled && !f.ghost && (f.source === "manual" || !config?.configuredSources || config.configuredSources.includes(f.source)));
  const first: Subject = shown[0] ?? { id: "claude", label: "Claude", warnAt: 70, critAt: 90 };
  const second: Subject = shown[1] ?? { id: "codex", label: "Codex", warnAt: 70, critAt: 90 };

  const message =
    sample === "several"
      ? composeAlert([sampleEvent("reset", first, now), sampleEvent("crit", second, now, "W")], now, h12)
      : sample === "summary"
        ? composeSummary([sampleEvent("crit", first, now - 6 * HOUR), sampleEvent("reset", first, now - 4 * HOUR)], now, h12, () => 0)
        : composeAlert([sampleEvent(sample, first, now)], now, h12);

  return (
    <Card aria-labelledby="alerts-preview">
      <CardHeader id="alerts-preview" title="What a message looks like" description="With made-up numbers." />
      <div className="grid gap-4 sm:grid-cols-2">
        <Select label="Event" options={SAMPLES} value={sample} onValueChange={(value) => setSample(value as Sample)} />
        <Select label="Sent to" options={SERVICES} value={service} onValueChange={(value) => setPicked(value as AlertService)} />
      </div>
      <div aria-live="polite" className="mt-4 rounded-sm border border-line bg-well p-3 sm:p-4">
        <Look service={service} message={message} />
      </div>
    </Card>
  );
}

const BAR = { crit: "border-crit", warn: "border-warn", ok: "border-glow", info: "border-accent" };

function Look({ service, message }: { service: AlertService; message: AlertMessage }) {
  const lines = bodyLines(message);
  switch (service) {
    case "discord":
      return (
        <div className="flex flex-col gap-2 text-sm text-text">
          <p className="break-words">
            {APP_NAME}: {message.title}
          </p>
          {lines.length > 0 && (
            <div className={cn("max-w-md rounded-sm border-l-4 bg-panel px-3 py-2.5", BAR[message.level])}>
              <Lines lines={lines} />
            </div>
          )}
        </div>
      );
    case "slack":
      return (
        <div className="flex flex-col gap-1.5 text-sm text-text">
          <p className="text-base font-bold break-words">{message.title}</p>
          <Lines lines={lines} />
          <p className="text-xs text-dim">{APP_NAME}</p>
        </div>
      );
    case "ntfy":
      return (
        <div className="max-w-sm rounded-md border border-line bg-panel px-3.5 py-3 text-sm text-text">
          <p className="flex justify-between gap-3 text-xs text-dim">
            <span>Your topic</span>
            <span>{message.level === "crit" ? "High priority" : "Normal priority"}</span>
          </p>
          <p className="mt-1 font-bold break-words">{message.title}</p>
          <Lines lines={lines} />
        </div>
      );
    case "telegram":
    case "googlechat":
      return <p className="max-w-md rounded-md bg-panel px-3.5 py-2.5 text-sm break-words whitespace-pre-line text-text">{messageText(message)}</p>;
    case "json":
      return (
        <pre tabIndex={0} aria-label="The JSON that is sent" className="t-num max-h-80 overflow-auto text-xs leading-relaxed whitespace-pre-wrap text-text [overflow-wrap:anywhere]">
          {JSON.stringify(JSON.parse(webhookRequest({ service, url: "" }, message).body), null, 2)}
        </pre>
      );
  }
}

function Lines({ lines }: { lines: string[] }): ReactNode {
  return lines.map((line, i) => (
    <p key={i} className="break-words">
      {line}
    </p>
  ));
}
