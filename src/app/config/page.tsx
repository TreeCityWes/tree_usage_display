"use client";

import { useEffect, useMemo, useRef, type ComponentType } from "react";
import { AuthGate } from "@/components/auth-gate";
import { AccountSection } from "@/components/settings/account-section";
import { AlertsSection } from "@/components/settings/alerts-section";
import { AppearanceSection } from "@/components/settings/appearance-section";
import { BackupSection } from "@/components/settings/backup-section";
import { DeviceSection } from "@/components/settings/device-section";
import { DisplaySection } from "@/components/settings/display-section";
import { FeedsSection } from "@/components/settings/feeds-section";
import { ProgrammeSection } from "@/components/settings/programme-section";
import { SaveStatus } from "@/components/settings/save-status";
import { sectionSummaries, type SectionKey } from "@/components/settings/section-summary";
import { SettingsNav } from "@/components/settings/settings-nav";
import { SECTION_ATTRIBUTE, SettingsSearch } from "@/components/settings/settings-search";
import { BoardsProvider, useBoards } from "@/components/settings/use-boards";
import { ConfigProvider, useConfig } from "@/components/settings/use-config";
import { PANELS_ATTRIBUTE, useHashSection } from "@/components/settings/use-hash-section";
import { ServerProvider, useServerNow, useShownLook } from "@/components/settings/use-server";
import { AppShell } from "@/components/site-nav";
import { Button, Card, EmptyState, Skeleton, type IconName } from "@/components/ui";
import { themeWireHex } from "@/lib/theme";

type Section = { key: SectionKey; label: string; icon: IconName; intro: string; Section: ComponentType };

/** Section order in the navigation; each key is its URL hash. */
const SECTIONS: readonly Section[] = [
  { key: "appearance", label: "Appearance", icon: "swatch", intro: "The face and colours of your screens.", Section: AppearanceSection },
  { key: "schedule", label: "Look schedule", icon: "sun", intro: "Change the face and colours by the clock.", Section: ProgrammeSection },
  { key: "feeds", label: "Feeds", icon: "gauge", intro: "The plans and services you follow.", Section: FeedsSection },
  { key: "alerts", label: "Alerts", icon: "bell", intro: "Get a message when a limit comes close.", Section: AlertsSection },
  { key: "display", label: "Display", icon: "screen", intro: "What the screens show, and when.", Section: DisplaySection },
  { key: "device", label: "Devices", icon: "chip", intro: "Your small displays and phones.", Section: DeviceSection },
  { key: "backup", label: "Backup", icon: "download", intro: "Keep a copy of your settings, or bring one back.", Section: BackupSection },
  { key: "account", label: "Account", icon: "key", intro: "Your password and the browsers signed in.", Section: AccountSection },
];
const SECTION_KEYS = SECTIONS.map(({ key }) => key) as [SectionKey, ...SectionKey[]];

function Loading() {
  const { error, reload } = useConfig();
  if (error) {
    return (
      <Card>
        <EmptyState icon="unlink" title="The settings did not load" action={<Button icon="refresh" onClick={() => void reload()}>Try again</Button>}>
          {error}
        </EmptyState>
      </Card>
    );
  }
  return (
    <div aria-busy="true" aria-label="Loading settings" className="flex flex-col gap-4">
      {[1, 2].map((n) => (
        <Card key={n} className="flex flex-col gap-4">
          <Skeleton className="h-6 w-1/3" />
          <Skeleton className="h-4 w-2/3" />
          <Skeleton className="h-24 w-full" />
        </Card>
      ))}
    </div>
  );
}

function SettingsShell({ active }: { active: SectionKey }) {
  const { apiOnScreens, collectors, config, demo, faceKey, feeds, quiet, themeKey, title } = useConfig();
  const { status: boards } = useBoards();
  const { theme } = useShownLook();
  const now = useServerNow(30_000);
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

  const summaries = useMemo(
    () =>
      config
        ? sectionSummaries({ config: { ...config, apiOnScreens, demo, feeds, quiet }, collectors, boards, look: { face: faceKey, theme: themeKey }, now: now ?? collectors?.lastAt ?? 0 })
        : {},
    [config, apiOnScreens, demo, feeds, quiet, collectors, boards, faceKey, themeKey, now],
  );

  return (
    <AppShell active="settings" heading="Settings" title={config ? title : undefined} wire={config ? themeWireHex(theme) : undefined}>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-x-8 gap-y-4 lg:grid-cols-[15rem_minmax(0,60rem)]">
        <SettingsNav
          items={SECTIONS}
          active={active}
          summaries={summaries}
          onPick={onPick}
          search={<SettingsSearch<SectionKey> onGo={() => (toTop.current = false)} />}
          status={config && <SaveStatus />}
        />
        {/* Hidden, not unmounted: half-typed fields and a running firmware upload survive a switch. */}
        <div {...{ [PANELS_ATTRIBUTE]: "" }} className="min-w-0">
          {config ? (
            SECTIONS.map(({ key, label, intro, Section }) => (
              <div key={key} role="region" aria-label={label} hidden={key !== active} {...{ [SECTION_ATTRIBUTE]: key }}>
                <div className="mb-4">
                  <h2 className="font-heading text-xl leading-tight font-semibold text-text">{label}</h2>
                  <p className="mt-0.5 text-sm text-dim">{intro}</p>
                </div>
                <Section />
              </div>
            ))
          ) : (
            <Loading />
          )}
        </div>
      </div>
    </AppShell>
  );
}

function SettingsPage() {
  const active = useHashSection(SECTION_KEYS);
  return (
    <BoardsProvider watching={active === "device"}>
      <SettingsShell active={active} />
    </BoardsProvider>
  );
}

export default function ConfigPage() {
  return (
    <AuthGate>
      <ConfigProvider>
        <ServerProvider>
          <SettingsPage />
        </ServerProvider>
      </ConfigProvider>
    </AuthGate>
  );
}
