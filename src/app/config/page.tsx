"use client";

import { useEffect, useRef } from "react";
import { AuthGate } from "@/components/auth-gate";
import { AlertsSection } from "@/components/settings/alerts-section";
import { AppearanceSection } from "@/components/settings/appearance-section";
import { BackupSection } from "@/components/settings/backup-section";
import { DeviceSection } from "@/components/settings/device-section";
import { DisplaySection } from "@/components/settings/display-section";
import { FeedsSection } from "@/components/settings/feeds-section";
import { SettingsNav } from "@/components/settings/settings-nav";
import { ConfigProvider, useConfig } from "@/components/settings/use-config";
import { PANELS_ATTRIBUTE, useHashSection } from "@/components/settings/use-hash-section";
import { AppShell } from "@/components/site-nav";
import { Icon } from "@/components/ui";
import { cydFace } from "@/lib/faces";
import { screenTheme, themeWireHex } from "@/lib/theme";
import { cn } from "@/lib/utils";

/** Section order in the navigation; each key is its URL hash. */
const SECTIONS = [
  { key: "appearance", label: "Appearance", Section: AppearanceSection },
  { key: "feeds", label: "Feeds", Section: FeedsSection },
  { key: "alerts", label: "Alerts", Section: AlertsSection },
  { key: "display", label: "Display", Section: DisplaySection },
  { key: "device", label: "Device", Section: DeviceSection },
  { key: "backup", label: "Backup", Section: BackupSection },
] as const;

type SectionKey = (typeof SECTIONS)[number]["key"];
const SECTION_KEYS = SECTIONS.map(({ key }) => key) as [SectionKey, ...SectionKey[]];

function StatusLine() {
  const { busy, error, note } = useConfig();
  if (!error && !note && !busy) return null;
  return (
    <p
      role="status"
      aria-live="polite"
      className={cn("flex items-center gap-2 rounded-md border bg-panel px-3 py-2 text-sm text-text", error ? "border-crit" : "border-line")}
    >
      <Icon name={error ? "crit" : note ? "ok" : "refresh"} size={18} className={error ? "text-crit" : note ? "text-ok" : "text-dim"} />
      {error ?? note ?? "Saving…"}
    </p>
  );
}

function SettingsShell() {
  const { config, title } = useConfig();
  const active = useHashSection(SECTION_KEYS);
  const toTop = useRef(false);

  /** A picked section opens at its top. Back and forward keep the browser's own scroll position. */
  useEffect(() => {
    if (toTop.current) window.scrollTo(0, 0);
    toTop.current = false;
  }, [active]);

  const onPick = (key: SectionKey) => {
    if (key === active) window.scrollTo(0, 0);
    else toTop.current = true;
  };

  /** The palette the screens show, as the payload's `th` carries it, so the page changes as soon as a look is applied. */
  const look = config && (config.look ?? { face: config.face, theme: config.theme });
  const wire =
    look && themeWireHex(screenTheme({ theme: look.theme, customBg: config.customBg ?? undefined, customGlow: config.customGlow ?? undefined, savedThemes: config.savedThemes }, cydFace(look.face)));

  return (
    <AppShell active="settings" title={title || undefined} wire={wire ?? undefined} heading="Settings">
        <StatusLine />
        <div className="grid grid-cols-[minmax(0,1fr)] gap-6 md:grid-cols-[10rem_minmax(0,1fr)]">
          <SettingsNav items={SECTIONS} active={active} onPick={onPick} />
          {/* Hidden, not unmounted: half-typed fields and a running firmware upload survive a switch. */}
          <div {...{ [PANELS_ATTRIBUTE]: "" }} className="min-w-0">
            {SECTIONS.map(({ key, label, Section }) => (
              <div key={key} role="region" aria-label={label} hidden={key !== active}>
                <Section />
              </div>
            ))}
          </div>
        </div>
    </AppShell>
  );
}

export default function ConfigPage() {
  return (
    <AuthGate>
      <ConfigProvider>
        <SettingsShell />
      </ConfigProvider>
    </AuthGate>
  );
}
