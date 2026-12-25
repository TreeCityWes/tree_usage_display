"use client";

import { useEffect, useRef } from "react";
import { AuthGate } from "@/components/auth-gate";
import { AlertsSection } from "@/components/settings/alerts-section";
import { AppearanceSection } from "@/components/settings/appearance-section";
import { BackupSection } from "@/components/settings/backup-section";
import { panelStyle } from "@/components/settings/controls";
import { DeviceSection } from "@/components/settings/device-section";
import { DisplaySection } from "@/components/settings/display-section";
import { FeedsSection } from "@/components/settings/feeds-section";
import { SettingsNav } from "@/components/settings/settings-nav";
import { ConfigProvider, useConfig } from "@/components/settings/use-config";
import { PANELS_ATTRIBUTE, useHashSection } from "@/components/settings/use-hash-section";
import { SiteNav } from "@/components/site-nav";
import { phosphor } from "@/lib/theme";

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
      className="rounded-sm px-3 py-2 text-[12px]"
      style={{
        ...panelStyle,
        color: error ? phosphor.crit : phosphor.glow,
        borderColor: error ? `${phosphor.crit}55` : phosphor.line,
      }}
    >
      {error ?? note ?? "Saving…"}
    </p>
  );
}

function SettingsShell() {
  const { title } = useConfig();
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

  return (
    <div
      className="min-h-screen w-full px-4 py-8"
      style={{ background: phosphor.bg, color: phosphor.text, fontFamily: "var(--font-share)" }}
    >
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-6">
        <SiteNav title={title || "USAGE MONITOR"} active="settings" />
        <StatusLine />
        <div className="grid grid-cols-[minmax(0,1fr)] gap-6 md:grid-cols-[10rem_minmax(0,1fr)]">
          <SettingsNav items={SECTIONS} active={active} onPick={onPick} />
          {/* Hidden, not unmounted: half-typed fields and a running firmware upload survive a switch. */}
          <main {...{ [PANELS_ATTRIBUTE]: "" }} className="min-w-0">
            {SECTIONS.map(({ key, label, Section }) => (
              <div key={key} role="region" aria-label={label} hidden={key !== active}>
                <Section />
              </div>
            ))}
          </main>
        </div>
      </div>
    </div>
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
