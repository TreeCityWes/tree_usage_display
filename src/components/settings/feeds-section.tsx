"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useProviderCheck } from "@/components/health";
import { Button, Card, CardHeader, EmptyState, Icon, Skeleton } from "@/components/ui";
import { FEEDS_HREF, linkedFeed } from "@/lib/feed-link";
import { Antigravity } from "./feeds/antigravity";
import { FeedsContext, type FeedsContextValue } from "./feeds/context";
import { FeedList } from "./feeds/feed-list";
import { ProviderGallery } from "./feeds/provider-gallery";
import { inUse } from "./feeds/status";
import { useReadings } from "./feeds/use-readings";
import { guideFor, type ProviderGuide } from "./providers";
import { useConfig } from "./use-config";

const calm = (): ScrollBehavior => (window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth");

/** What is tracked, then what could be. */
export function FeedsSection() {
  const { busy, config, feeds, saveConfig, setCollectors } = useConfig();
  const anchor = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const agy = useRef<HTMLDivElement>(null);
  const { readings, refresh } = useReadings(anchor, setCollectors);
  const { check, checking, error: checkError } = useProviderCheck(setCollectors);
  const [openId, setOpenId] = useState<string | null>(() => linkedFeed(feeds, window.location.search));
  const [agyOpen, setAgyOpen] = useState(false);

  const goTo = useCallback((id: string) => {
    // After the row has opened and any dialog has given the focus back.
    window.setTimeout(() => {
      const row = anchor.current?.querySelector<HTMLElement>(`[data-feed-row="${CSS.escape(id)}"]`);
      row?.scrollIntoView({ block: "start", behavior: calm() });
      row?.querySelector<HTMLElement>("h4 button")?.focus({ preventScroll: true });
    }, 60);
  }, []);
  const reveal = useCallback((id: string) => {
    setOpenId(id);
    goTo(id);
  }, [goTo]);
  // "Feed settings" elsewhere in the app opens this page at one feed. The address then drops it, so a reload does not jump again.
  useEffect(() => {
    if (!new URLSearchParams(window.location.search).has("feed")) return;
    if (openId) goTo(openId);
    window.history.replaceState(null, "", FEEDS_HREF);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, for the link that opened the page
  }, []);
  const showAntigravity = useCallback(() => {
    setAgyOpen(true);
    window.setTimeout(() => {
      agy.current?.scrollIntoView({ block: "start", behavior: calm() });
      agy.current?.focus({ preventScroll: true });
    }, 60);
  }, []);

  const shared = useMemo<FeedsContextValue>(
    () => ({ check, checking, checkError, readings, refresh, openId, setOpenId, reveal, showAntigravity }),
    [check, checking, checkError, readings, refresh, openId, reveal, showAntigravity],
  );

  const configured = config?.configuredSources ?? [];
  const secrets = config?.secrets ?? {};
  const tracks = (source: string) => inUse(source, guideFor(source), configured, secrets);
  const tracked = feeds.filter((feed) => tracks(feed.source));
  const isTracked = (guide: ProviderGuide) => feeds.some((feed) => (guide.sources as string[]).includes(feed.source)) && guide.sources.some(tracks);

  const addAnother = () => {
    search.current?.scrollIntoView({ block: "center", behavior: calm() });
    search.current?.focus({ preventScroll: true });
  };

  return (
    <FeedsContext.Provider value={shared}>
      <div ref={anchor} className="flex flex-col gap-6 font-sans">
        <Card>
          <CardHeader
            title="Your feeds"
            description={config === null || tracked.length === 0 ? undefined : "What you are tracking, in the order your screens show it. Open one to change it."}
            icon="gauge"
            actions={
              tracked.length > 0 && (
                <>
                  <Button icon="refresh" busy={checking === "all"} onClick={() => void check().then(refresh)}>
                    {checking === "all" ? "Checking" : "Check all"}
                  </Button>
                  <Button variant="primary" icon="plus" onClick={addAnother}>
                    Add
                  </Button>
                </>
              )
            }
          />
          {checkError && (
            <p role="alert" className="mb-4 flex gap-2 text-sm text-crit">
              <Icon name="crit" size={18} className="mt-px" />
              {checkError}
            </p>
          )}
          {config === null ? (
            <div aria-busy="true" className="flex flex-col gap-4">
              <Skeleton className="h-12" />
              <Skeleton className="h-12" />
              <Skeleton className="h-12" />
            </div>
          ) : tracked.length === 0 ? (
            <EmptyState icon="gauge" title="Nothing is tracked yet" action={<Button variant="primary" icon="plus" onClick={addAnother}>Add a provider</Button>}>
              Connect a plan or an API account, and its limits appear on your dashboard and screens.
            </EmptyState>
          ) : (
            <>
              <FeedList tracked={tracked} configured={configured} />
              <div className="mt-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-[0.8125rem] text-dim">
                <p>{config.customOrder ? "This is your own order." : "Sorted for you: short limits first. Drag a feed by its handle to choose your own order."}</p>
                {config.customOrder && (
                  <Button size="sm" busy={busy} onClick={() => void saveConfig({ order: null })}>
                    Use the automatic order
                  </Button>
                )}
              </div>
            </>
          )}
        </Card>
        <ProviderGallery search={search} isTracked={isTracked} />
        {/* Always in this place: moving it when the first report arrives would close the dialog that waits for it. */}
        {config !== null && (agyOpen || tracks("antigravity")) && <Antigravity heading={agy} />}
      </div>
    </FeedsContext.Provider>
  );
}
