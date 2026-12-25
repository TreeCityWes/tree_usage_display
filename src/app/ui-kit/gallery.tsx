"use client";

import { useMemo, useState, type ReactNode } from "react";
import { useUiTheme } from "@/components/display-theme";
import { AppShell } from "@/components/site-nav";
import {
  AreaChart, Badge, Button, ButtonLink, Card, CardHeader, ColorInput, ConnectionStatus, CopyButton, Dialog, Disclosure, EmptyState,
  Icon, IconButton, ICON_NAMES, InfoTip, Input, Meter, PasswordInput, Popover, providerIcon, Segmented, Select, Skeleton, Slider,
  Sparkline, StatusPill, Switch, Tabs, Tooltip, useToast,
} from "@/components/ui";
import { COLORWAYS, FEED_COLORS, findThemePreset, THEME_PRESETS, themeWireHex } from "@/lib/theme";

const T0 = Date.UTC(2026, 0, 5, 9);
const POINTS = Array.from({ length: 49 }, (_, i) => ({
  t: T0 + i * 360_000,
  v: i > 14 && i < 18 ? null : Math.min(100, i * 1.45 + Math.sin(i / 3) * 4 + 4),
}));
const LAST = POINTS[POINTS.length - 1];
const FORECAST = [LAST, { t: LAST.t + 3_600_000, v: 88 }, { t: LAST.t + 7_200_000, v: 100 }];
const SOURCES = ["claude", "claude-fable", "anthropic", "codex", "openai", "opencode", "kimi", "zai", "grok", "cursor", "antigravity", "antigravity-3p", "ollama", "elevenlabs", "copilot", "openrouter", "deepseek", "manual"];

function Row({ children }: { children: ReactNode }) {
  return <div className="flex flex-wrap items-center gap-3">{children}</div>;
}

function Swatches() {
  const { tokens } = useUiTheme();
  return (
    <ul className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-6">
      {Object.entries(tokens).map(([name, value]) => (
        <li key={name} className="flex items-center gap-2 text-xs text-dim">
          <span className="size-6 shrink-0 rounded-[4px] border border-edge" style={{ background: value }} />
          {name}
        </li>
      ))}
    </ul>
  );
}

function FeedColours() {
  const { ink } = useUiTheme();
  return (
    <Row>
      {Object.entries(FEED_COLORS).slice(0, 8).map(([name, hex]) => (
        <span key={name} className="inline-flex items-center gap-1.5 text-sm">
          <span className="h-0.5 w-5" style={{ background: ink(hex, 3) }} />
          {name}
        </span>
      ))}
    </Row>
  );
}

export function Gallery({ initial }: { initial?: string }) {
  const [theme, setTheme] = useState(findThemePreset(initial)?.key ?? "phosphor");
  const wire = useMemo(() => themeWireHex(findThemePreset(theme)!), [theme]);
  const { toast } = useToast();
  const [on, setOn] = useState(true);
  const [screen, setScreen] = useState<"portrait" | "landscape">("portrait");
  const [warnAt, setWarnAt] = useState(70);
  const [colour, setColour] = useState("#36ff9a");
  const [tab, setTab] = useState("day");
  const [dialog, setDialog] = useState(false);
  const [busy, setBusy] = useState(false);

  return (
    <AppShell
      active="dashboard"
      title="USAGE MONITOR"
      wire={wire}
      status={<ConnectionStatus state="live" detail="Checked 1 min ago" />}
      heading="UI kit"
      intro="Every primitive, on any palette. Development only."
      actions={
        <Select
          label="Palette"
          hideLabel
          fieldClassName="w-56"
          value={theme}
          onValueChange={setTheme}
          options={[
            { label: "Classic", options: THEME_PRESETS.map((p) => ({ value: p.key, label: p.name })) },
            { label: "Face colorways", options: COLORWAYS.map((p) => ({ value: p.key, label: `${p.name} (${p.face})` })) },
          ]}
        />
      }
    >
      <Card>
        <CardHeader title="Buttons" description="One primary per view. Quiet for actions that repeat in rows." icon="play" />
        <div className="flex flex-col gap-4">
          <Row>
            <Button variant="primary" icon="check">Save changes</Button>
            <Button icon="refresh" busy={busy} onClick={() => { setBusy(true); window.setTimeout(() => setBusy(false), 2500); }}>{busy ? "Checking" : "Check now"}</Button>
            <Button variant="quiet">Cancel</Button>
            <Button variant="danger" icon="trash">Remove feed</Button>
            <Button disabled>Unavailable</Button>
          </Row>
          <Row>
            <Button size="sm">Small</Button>
            <Button size="lg" variant="primary">Large</Button>
            <ButtonLink href="/config" iconEnd="chevron-right">Settings</ButtonLink>
            <Tooltip content="Moves this feed up one place"><IconButton icon="chevron-up" label="Move up" variant="secondary" /></Tooltip>
            <IconButton icon="edit" label="Rename" />
            <CopyButton value="http://192.168.1.10:43127/display" label="Copy address" />
            <CopyButton value="http://192.168.1.10:43127/display" label="Copy address" iconOnly />
          </Row>
        </div>
      </Card>

      <Card>
        <CardHeader title="Fields" icon="edit" />
        <div className="grid gap-5 sm:grid-cols-2">
          <Input label="Display title" hint="Up to 14 characters, shown in the header." defaultValue="USAGE MONITOR" maxLength={14} />
          <Input label="Weekly budget" type="number" mono suffix="USD" defaultValue={50} error="Enter an amount above 0." />
          <PasswordInput label="Admin password" autoComplete="off" defaultValue="Il1O0 example" hint="At least 8 characters." />
          <Select label="Refresh every" info="How often this page asks the server for new readings." defaultValue="8" options={[{ value: "8", label: "8 seconds" }, { value: "30", label: "30 seconds" }]} />
          <ColorInput label="Glow colour" value={colour} onValueChange={setColour} hint="Used for lit marks and the main button." />
          <Slider label="Warn at" value={warnAt} min={1} max={99} onValueChange={setWarnAt} format={(v) => `${v}%`} hint="The meter turns amber here." />
          <Segmented label="Orientation" value={screen} onValueChange={setScreen} options={[{ value: "portrait", label: "Portrait", icon: "phone" }, { value: "landscape", label: "Landscape", icon: "screen" }]} />
          <Switch label="Show API feeds on screens" hint="Off keeps them on the dashboard only." checked={on} onCheckedChange={setOn} />
        </div>
      </Card>

      <Card>
        <CardHeader title="Status and meters" icon="gauge" actions={<StatusPill state="warn">1 feed is high</StatusPill>} />
        <Row>
          <StatusPill state="ok" />
          <StatusPill state="warn" />
          <StatusPill state="crit" />
          <StatusPill state="stale" />
          <StatusPill state="off" />
          <Badge>Max plan</Badge>
          <Badge tone="accent" icon="key">Uses a key</Badge>
          <ConnectionStatus state="connecting" />
          <ConnectionStatus state="down" />
        </Row>
        <div className="mt-6 grid gap-6 sm:grid-cols-2">
          {([[48, "Claude, weekly", "Sun 6:00"], [83, "Claude Fable, weekly", "Sun 6:00"], [94, "Codex, weekly", "Fri 14:00"], [21, "SuperGrok, weekly", "3 days old"]] as const).map(([v, name, note], i) => (
            <div key={name}>
              <div className="mb-2 flex items-baseline justify-between gap-3">
                <span className="text-sm font-medium">{name}</span>
                <span className="t-num text-2xl leading-none">{v}%</span>
              </div>
              <Meter label={name} value={v} warnAt={warnAt} critAt={Math.max(90, warnAt + 1)} muted={i === 3} size={i === 0 ? "lg" : i === 1 ? "sm" : "md"} marker={i === 0 ? 61 : undefined} />
              <p className="mt-1.5 text-[0.8125rem] text-dim">{i === 3 ? "Last reading " : "Resets "}{note}</p>
            </div>
          ))}
        </div>
      </Card>

      <Card>
        <CardHeader title="Charts" icon="chart" description={<>The dashed line is the forecast from your <InfoTip term="burn rate">How fast you have been using the limit lately, in percent per hour.</InfoTip>.</>} />
        <AreaChart label="Claude 5-hour window, percent used" points={POINTS} forecast={FORECAST} max={100} formatValue={(v) => `${Math.round(v)}%`} thresholds={[{ value: 70, label: "Warn", tone: "warn" }, { value: 90, label: "Critical", tone: "crit" }]} />
        <div className="mt-6 grid gap-6 sm:grid-cols-3">
          <Sparkline values={POINTS.map((p) => p.v)} max={100} label="Rising to 70%" />
          <Sparkline values={[3, 6, 4, 9, 12, 7, 3, 2, 8, 14, 11]} color="var(--ui-ink-glow)" />
          <Sparkline values={[80, 82, 85, 91, 94, 94]} max={100} color="var(--ui-ink-crit)" height={48} />
        </div>
        <div className="mt-6"><FeedColours /></div>
      </Card>

      <Card>
        <CardHeader title="Overlays" icon="copy" />
        <Row>
          <Button onClick={() => setDialog(true)}>Open dialog</Button>
          <Popover label="Filter feeds" align="start" trigger={<Button icon="sliders">Filter</Button>}>
            {(close) => (
              <div className="flex flex-col gap-3">
                <Switch label="Only high feeds" checked={on} onCheckedChange={setOn} />
                <Button size="sm" onClick={close}>Done</Button>
              </div>
            )}
          </Popover>
          <Button onClick={() => toast({ title: "Settings saved", tone: "ok" })}>Show toast</Button>
          <Button onClick={() => toast({ title: "Codex could not be read", detail: "Its sign-in expired. Run codex once on the server.", tone: "crit", action: { label: "Try again", onClick: () => undefined } })}>Show error</Button>
          <span className="inline-flex items-center gap-1 text-sm">5-hour window <InfoTip label="About the 5-hour window">A limit that starts with your first message and clears five hours later.</InfoTip></span>
        </Row>
        <Dialog
          open={dialog}
          onClose={() => setDialog(false)}
          title="Remove Cursor sample?"
          description="Its history goes too. This cannot be undone."
          footer={<><Button onClick={() => setDialog(false)}>Keep it</Button><Button variant="danger" icon="trash" onClick={() => { setDialog(false); toast({ title: "Feed removed" }); }}>Remove feed</Button></>}
        >
          <Input label="Type the feed name to confirm" autoComplete="off" />
          <Row><span className="mt-4 inline-flex items-center gap-1">History <InfoTip label="About history">Readings kept for the charts on Insights.</InfoTip></span><CopyButton className="mt-4" value="copied from a dialog" /></Row>
        </Dialog>
      </Card>

      <Card>
        <CardHeader title="Structure" icon="page" />
        <Tabs
          label="Range"
          value={tab}
          onValueChange={setTab}
          items={[
            { id: "day", label: "Day", content: <div className="flex flex-col gap-2"><Skeleton className="h-6 w-1/3" /><Skeleton /><Skeleton className="w-3/4" /></div> },
            { id: "week", label: "Week", badge: <Badge>7</Badge>, content: <p className="text-sm">Seven days of readings.</p> },
            { id: "empty", label: "Empty", content: <EmptyState icon="chart" title="No readings yet" action={<Button icon="refresh">Check now</Button>}>The first point appears after the next check, in about three minutes.</EmptyState> },
          ]}
        />
        <div className="mt-6 flex flex-col gap-2">
          <Disclosure name="kit" title="Where do these numbers come from?" meta="2 sources" open>
            From the sign-ins already on the server, and from keys you add in Settings.
          </Disclosure>
          <Disclosure name="kit" title="What does stale mean?">The provider has not answered for ten minutes.</Disclosure>
        </div>
      </Card>

      <Card>
        <CardHeader title="Type" icon="book" />
        <p className="t-label text-dim">Instrument label</p>
        <p className="font-heading text-3xl font-semibold">Heading in Oxanium</p>
        <p className="t-num text-5xl">62% 14:05:09</p>
        <p className="mt-2 max-w-prose text-base">Body copy in Atkinson Hyperlegible: I, l and 1 differ, and so do O and 0. Use it for every sentence.</p>
        <p className="max-w-prose text-sm text-dim">Secondary copy, 14px. <span className="text-accent">Accent</span>, <span className="text-ok">ok</span>, <span className="text-warn">warn</span>, <span className="text-crit">critical</span>.</p>
      </Card>

      <Card>
        <CardHeader title="Icons" icon="swatch" description="Provider marks are neutral shapes, not logos." />
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(5.5rem,1fr))] gap-3">
          {ICON_NAMES.map((name) => (
            <li key={name} className="flex flex-col items-center gap-1.5 text-center text-xs text-dim"><Icon name={name} size={24} className="text-text" />{name}</li>
          ))}
        </ul>
        <div className="mt-5 flex flex-wrap gap-4 border-t border-line pt-4">
          {SOURCES.map((s) => <span key={s} className="inline-flex items-center gap-1.5 text-sm"><Icon name={providerIcon(s)} />{s}</span>)}
        </div>
      </Card>

      <Card>
        <CardHeader title="Tokens" icon="swatch" />
        <Swatches />
      </Card>
    </AppShell>
  );
}
