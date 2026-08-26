"use client";

import { useEffect, useMemo, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { LEVEL_COLOR } from "@/lib/theme";
import type { CollectorStatus, FeedSnapshot, SnapshotPayload, WindowKey } from "@/lib/types";
import { cn } from "@/lib/utils";

const WINDOW_LABEL: Record<WindowKey, string> = {
  hour: "Hour",
  day: "Day",
  week: "Week",
};

function collectorBadge(state: NonNullable<CollectorStatus["providers"][number]["state"]>) {
  if (state === "ok") return { label: "Live", className: "bg-[#ffc857]/10 text-[#ffc857] border-[#ffc857]/25" };
  if (state === "error") return { label: "Error", className: "bg-[#ff4d3a]/15 text-[#ff4d3a] border-[#ff4d3a]/30" };
  return { label: "Skipped", className: "bg-muted text-muted-foreground border-border" };
}

function CollectorCard({
  collectors,
  busy,
  onCollect,
}: {
  collectors?: CollectorStatus;
  busy: boolean;
  onCollect: () => void;
}) {
  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between gap-3">
          <div>
            <CardTitle className="font-[family-name:var(--font-chakra)] tracking-[0.12em]">Collectors</CardTitle>
            <CardDescription>
              Server-side polls, every {Math.round((collectors?.staleAfterMs ?? 180000) / 60000)} min. Keys stay in{" "}
              <code>.env.local</code>. Firmware never sees them.
            </CardDescription>
          </div>
          <Button size="sm" variant="outline" disabled={busy} onClick={onCollect}>
            Refresh now
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-2">
        {(collectors?.providers ?? []).map((provider) => {
          const badge = collectorBadge(provider.state);
          return (
            <div key={provider.id} className="flex items-start justify-between gap-3 rounded-lg border bg-card/40 px-3 py-2">
              <div>
                <div className="flex items-center gap-2">
                  <p className="text-sm font-medium">{provider.label}</p>
                  <Badge variant="outline" className={cn("text-[10px]", badge.className)}>
                    {badge.label}
                  </Badge>
                </div>
                <p className="mt-0.5 text-[11px] text-muted-foreground">{provider.detail}</p>
              </div>
            </div>
          );
        })}
        {!collectors?.providers.length ? (
          <p className="text-sm text-muted-foreground">Copy <code>.env.example</code> to <code>.env.local</code> and add keys.</p>
        ) : null}
      </CardContent>
    </Card>
  );
}

function levelBadge(level: FeedSnapshot["level"]) {
  if (level === "crit")
    return { label: "Critical", className: "bg-[#ff4d3a]/15 text-[#ff4d3a] border-[#ff4d3a]/30" };
  if (level === "warn")
    return { label: "Warning", className: "bg-[#ff8c42]/15 text-[#ff8c42] border-[#ff8c42]/30" };
  return { label: "Nominal", className: "bg-[#ffc857]/10 text-[#ffc857] border-[#ffc857]/25" };
}

export function Workshop({
  snapshot,
  busy,
  error,
  onRefresh,
  onSimulate,
  onInterval,
  onIngest,
  onReset,
  onDelete,
  onAdd,
  onCollect,
}: {
  snapshot: SnapshotPayload | null;
  busy: boolean;
  error: string | null;
  onRefresh: () => void;
  onSimulate: (value: boolean) => void;
  onInterval: (ms: number) => void;
  onIngest: (feedId: string, amount: number) => void;
  onReset: (feedId: string) => void;
  onDelete: (feedId: string) => void;
  onAdd: (payload: {
    label: string;
    short: string;
    unit: string;
    color: string;
    hour: number;
    day: number;
    week: number;
    burnPerMinute: number;
  }) => void;
  onCollect: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({
    label: "",
    short: "",
    unit: "calls",
    color: "#ffc857",
    hour: 100,
    day: 1000,
    week: 5000,
    burnPerMinute: 0.4,
  });
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  const [origin, setOrigin] = useState<string>("");

  useEffect(() => {
    const raf = requestAnimationFrame(() => setOrigin(window.location.origin));
    return () => cancelAnimationFrame(raf);
  }, []);

  const endpoint = "/api/device";

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}${endpoint}`);
    } catch {
      /* ignore */
    }
  };

  const empty = !snapshot || snapshot.feeds.length === 0;
  const pollSec = Math.round((snapshot?.pollIntervalMs ?? 8000) / 1000);

  const formValid = useMemo(
    () => form.label.trim().length > 0 && form.hour > 0 && form.day > 0 && form.week > 0,
    [form],
  );

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="font-[family-name:var(--font-chakra)] tracking-[0.12em]">Bench</CardTitle>
          <CardDescription>
            Companion server for the ESP32. The board polls a tiny JSON payload every {pollSec}s.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="outline" className={snapshot ? "border-[#ffc857]/30 text-[#ffc857]" : ""}>
              {snapshot ? "Live store" : "Waiting"}
            </Badge>
            <Badge variant="outline">{snapshot?.simulate ? "Simulator on" : "Simulator off"}</Badge>
            <Badge variant="outline">
              {snapshot?.alerts ? `${snapshot.alerts} alert${snapshot.alerts === 1 ? "" : "s"}` : "No alerts"}
            </Badge>
          </div>

          {error ? (
            <p className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {error}
            </p>
          ) : null}

          <div className="flex items-center justify-between gap-4">
            <div>
              <Label htmlFor="simulate">Live burn</Label>
              <p className="text-xs text-muted-foreground">Tick usage so the bezel moves without real traffic.</p>
            </div>
            <Switch
              id="simulate"
              checked={snapshot?.simulate ?? true}
              onCheckedChange={onSimulate}
              disabled={busy}
            />
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label>Poll interval</Label>
              <span className="font-mono text-xs text-muted-foreground">{pollSec}s</span>
            </div>
            <Slider
              min={5}
              max={10}
              step={1}
              value={[pollSec]}
              onValueChange={([v]) => onInterval(v * 1000)}
              disabled={busy}
            />
            <p className="text-xs text-muted-foreground">ESP32 and this preview both honor 5–10 seconds.</p>
          </div>

          <Separator />

          <div className="space-y-2">
            <Label>Device endpoint</Label>
            <div className="flex gap-2">
              <Input readOnly value={origin ? `${origin}/api/device` : "http://<lan-ip>:43127/api/device"} className="font-mono text-xs" />
              <Button type="button" variant="outline" onClick={copy}>
                Copy
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              Copy writes the absolute URL for this session. Paste it into <code>secrets.h</code> using your LAN IP so the CYD can reach it.
            </p>
          </div>
        </CardContent>
      </Card>

      <CollectorCard collectors={snapshot?.collectors} busy={busy} onCollect={onCollect} />

      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between gap-3">
            <div>
              <CardTitle className="font-[family-name:var(--font-chakra)] tracking-[0.12em]">Feeds</CardTitle>
              <CardDescription>Hourly, daily, and weekly caps. One ingest counts against all three windows.</CardDescription>
            </div>
            <Dialog open={open} onOpenChange={setOpen}>
              <DialogTrigger asChild>
                <Button size="sm">Add feed</Button>
              </DialogTrigger>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>New subscription</DialogTitle>
                  <DialogDescription>
                    Limits are hard caps. Burn per minute only applies while the simulator is on.
                  </DialogDescription>
                </DialogHeader>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5 sm:col-span-2">
                    <Label htmlFor="label">Name</Label>
                    <Input
                      id="label"
                      value={form.label}
                      onChange={(e) => setForm({ ...form, label: e.target.value })}
                      placeholder="Anthropic API"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="short">LCD label</Label>
                    <Input
                      id="short"
                      value={form.short}
                      onChange={(e) => setForm({ ...form, short: e.target.value })}
                      placeholder="CLAUDE"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="unit">Unit</Label>
                    <Input
                      id="unit"
                      value={form.unit}
                      onChange={(e) => setForm({ ...form, unit: e.target.value })}
                      placeholder="tokens"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="hour">Hourly limit</Label>
                    <Input
                      id="hour"
                      type="number"
                      min={1}
                      value={form.hour}
                      onChange={(e) => setForm({ ...form, hour: Number(e.target.value) })}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="day">Daily limit</Label>
                    <Input
                      id="day"
                      type="number"
                      min={1}
                      value={form.day}
                      onChange={(e) => setForm({ ...form, day: Number(e.target.value) })}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="week">Weekly limit</Label>
                    <Input
                      id="week"
                      type="number"
                      min={1}
                      value={form.week}
                      onChange={(e) => setForm({ ...form, week: Number(e.target.value) })}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="burn">Simulated burn / min</Label>
                    <Input
                      id="burn"
                      type="number"
                      min={0}
                      step={0.1}
                      value={form.burnPerMinute}
                      onChange={(e) => setForm({ ...form, burnPerMinute: Number(e.target.value) })}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="color">Color</Label>
                    <Input
                      id="color"
                      type="color"
                      value={form.color}
                      onChange={(e) => setForm({ ...form, color: e.target.value })}
                      className="h-8 w-full cursor-pointer"
                    />
                  </div>
                </div>
                <DialogFooter>
                  <Button
                    disabled={!formValid || busy}
                    onClick={() => {
                      onAdd(form);
                      setOpen(false);
                      setForm({
                        label: "",
                        short: "",
                        unit: "calls",
                        color: "#ffc857",
                        hour: 100,
                        day: 1000,
                        week: 5000,
                        burnPerMinute: 0.4,
                      });
                    }}
                  >
                    Save feed
                  </Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          {empty ? (
            <div className="rounded-lg border border-dashed px-4 py-8 text-center">
              <p className="text-sm font-medium">No subscriptions yet</p>
              <p className="mt-1 text-sm text-muted-foreground">
                Add a feed to light the LCD. GitHub Actions is seeded as a daily-critical example if you reset the store.
              </p>
              <Button className="mt-4" variant="outline" size="sm" onClick={onRefresh}>
                Reload snapshot
              </Button>
            </div>
          ) : (
            snapshot.feeds.map((feed) => {
              const badge = levelBadge(feed.level);
              return (
                <div key={feed.id} className="rounded-lg border bg-card/40 p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="size-2 rounded-full" style={{ background: feed.color }} />
                        <p className="text-sm font-medium">{feed.label}</p>
                        <Badge variant="outline" className={cn("text-[10px]", badge.className)}>
                          {badge.label}
                        </Badge>
                      </div>
                      <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">
                        {feed.short} · {feed.unit}
                      </p>
                    </div>
                    <div className="flex gap-1">
                      <Button size="xs" variant="outline" onClick={() => onReset(feed.id)} disabled={busy}>
                        Reset
                      </Button>
                      <Button size="xs" variant="ghost" onClick={() => onDelete(feed.id)} disabled={busy}>
                        Remove
                      </Button>
                    </div>
                  </div>
                  <div className="mt-3 grid gap-2 sm:grid-cols-3">
                    {(["hour", "day", "week"] as WindowKey[]).map((key) => {
                      const w = feed.windows[key];
                      const pct = Math.min(100, w.pct);
                      return (
                        <div key={key}>
                          <div className="flex justify-between text-[11px] text-muted-foreground">
                            <span>{WINDOW_LABEL[key]}</span>
                            <span className="font-mono">
                              {Math.round(w.used)}/{w.limit}
                            </span>
                          </div>
                          <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-muted">
                            <div
                              className="h-full rounded-full"
                              style={{
                                width: `${pct}%`,
                                background:
                                  w.level === "crit"
                                    ? LEVEL_COLOR.crit
                                    : w.level === "warn"
                                      ? LEVEL_COLOR.warn
                                      : LEVEL_COLOR.ok,
                              }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  <div className="mt-3 flex gap-2">
                    <Input
                      className="h-8 font-mono text-xs"
                      inputMode="decimal"
                      value={amounts[feed.id] ?? "5"}
                      onChange={(e) => setAmounts((prev) => ({ ...prev, [feed.id]: e.target.value }))}
                    />
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={busy}
                      onClick={() => onIngest(feed.id, Number(amounts[feed.id] ?? 5) || 5)}
                    >
                      Log usage
                    </Button>
                  </div>
                </div>
              );
            })
          )}
        </CardContent>
      </Card>
    </div>
  );
}
