"use client";

import { useCallback, useRef, useState, useSyncExternalStore } from "react";
import { FaceGallery } from "@/components/appearance/face-gallery";
import { PaletteBrowser, usesTheme } from "@/components/appearance/palette-browser";
import { LookActions, StageControls, StageInfo, StagePicture, type StageView } from "@/components/appearance/stage";
import { ThemeEditor } from "@/components/appearance/theme-editor";
import { useInView } from "@/components/appearance/use-in-view";
import { useLook } from "@/components/appearance/use-look";
import { useReadings } from "@/components/appearance/use-readings";
import { ButtonLink, Icon, Skeleton, Tabs } from "@/components/ui";
import { findFace } from "@/lib/faces";
import { cn } from "@/lib/utils";
import { useConfig } from "./use-config";

/*
 * On a phone only the picture stays in view while the choices scroll; side by
 * side, the whole stage does. Never on a screen too short to leave them room.
 */
const PICTURE_STAYS = "top-11 z-[5] [@media(min-height:640px)]:sticky @3xl:static!";
const STAGE_STAYS = { landscape: "@3xl:[@media(min-height:640px)]:sticky", other: "@3xl:[@media(min-height:900px)]:sticky" };

const REDUCED = "(prefers-reduced-motion: reduce)";
function onReduced(cb: () => void) {
  const mq = window.matchMedia(REDUCED);
  mq.addEventListener("change", cb);
  return () => mq.removeEventListener("change", cb);
}

/** How the screens look. A pick is previewed on the stage and reaches the screens when it is applied. */
export function AppearanceSection() {
  const { config } = useConfig();
  const look = useLook();
  const [root, setRoot] = useState<HTMLElement | null>(null);
  const shown = useInView(root);
  const [sample, setSample] = useState(false);
  const readings = useReadings(shown, sample);
  const [view, setView] = useState<StageView>("landscape");
  const [tab, setTab] = useState("face");
  const tabs = useRef<HTMLDivElement>(null);
  const reduced = useSyncExternalStore(onReduced, () => window.matchMedia(REDUCED).matches, () => false);

  /** How much of the top the stage covers, so a card focused by keyboard is scrolled clear of it. */
  const stage = useCallback(
    (el: HTMLDivElement | null) => {
      if (!el || !root) return;
      const observer = new ResizeObserver(() => root.style.setProperty("--stage-h", `${el.offsetHeight + 100}px`));
      observer.observe(el);
      return () => observer.disconnect();
    },
    [root],
  );

  const programme = config?.programme;
  /** A schedule decides the look, so what is applied here waits behind it. Demo mode ignores the schedule. */
  const held = programme !== undefined && programme.mode !== "off" && !config?.demo;
  const showing = findFace(readings.payload?.fc ?? config?.look?.face);

  const openEditor = () => {
    // Work in progress is picked up again; otherwise the editor opens what is being previewed.
    if (look.session?.dirty) {
      if (!look.editing) look.choose({ face: look.look.face, theme: "editing" });
    } else look.startFrom(look.look.theme);
    setTab("editor");
  };
  /** From the palette list the editor opens above the fold, with focus on its tab. */
  const editFromList = () => {
    openEditor();
    requestAnimationFrame(() => {
      tabs.current?.scrollIntoView({ block: "start" });
      tabs.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus({ preventScroll: true });
    });
  };
  const live = (theme: string) => (held ? usesTheme(programme, theme) : look.stored.theme === theme);

  return (
    <section ref={setRoot} aria-label="Look" className="@container flex flex-col gap-5 font-sans text-text">
      {held && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-md border border-accent/40 bg-soft-accent px-4 py-3">
          <Icon name="stale" className="text-accent" />
          <p className="min-w-0 flex-1 basis-64 text-sm text-text">
            <strong className="font-semibold">{programme.mode === "schedule" ? "A look schedule is on." : "Looks are taking turns."}</strong> It decides what your screens show, now {showing.name}. What you save here is used when
            you turn it off.
          </p>
          <ButtonLink href="#schedule" size="sm">
            {programme.mode === "schedule" ? "Open the schedule" : "Open the rotation"}
          </ButtonLink>
        </div>
      )}

      {!look.ready ? (
        <div aria-busy="true" className="flex flex-col gap-4">
          <Skeleton className="h-60 w-full" />
          <Skeleton className="h-8 w-1/3" />
          <Skeleton className="h-40 w-full" />
        </div>
      ) : (
        <>
          <div
            className={cn(
              view === "landscape" ? STAGE_STAYS.landscape : STAGE_STAYS.other,
              "contents @3xl:top-0 @3xl:z-10 @3xl:grid @3xl:grid-cols-[minmax(0,1fr)_15rem] @3xl:grid-rows-[auto_1fr] @3xl:items-start @3xl:gap-5 @3xl:bg-bg @3xl:py-3",
            )}
          >
            <div ref={stage} className={cn("-mx-1 bg-bg px-1 py-2 @3xl:m-0 @3xl:p-0", view === "landscape" && PICTURE_STAYS)}>
              <StagePicture {...{ look, readings, view, reduced }} />
            </div>
            <div className="flex flex-col gap-4 @3xl:row-span-2">
              <StageInfo look={look} held={held} />
              <div className="hidden flex-wrap gap-2 @3xl:flex">
                <LookActions look={look} held={held} />
              </div>
            </div>
            <StageControls {...{ view, onView: setView, readings, sample, onSample: setSample }} />
          </div>

          <div ref={tabs} className="scroll-mt-(--stage-h,1rem) [&_:is(button,input,select)]:scroll-mt-(--stage-h,1rem)">
          <Tabs
            label="Change the look"
            value={tab}
            onValueChange={(id) => (id === "editor" ? openEditor() : setTab(id))}
            items={[
              { id: "face", label: "Faces", icon: "screen", content: <FaceGallery look={look} feeds={readings.feeds} /> },
              { id: "palette", label: "Palettes", icon: "swatch", content: <PaletteBrowser look={look} programme={programme} held={held} onEdit={editFromList} /> },
              { id: "editor", label: "Your own", icon: "edit", content: <ThemeEditor look={look} live={live} /> },
            ]}
          />
          </div>

          <p className="flex flex-wrap items-center gap-x-2 text-sm text-dim">
            Looking for the colour of one feed? That is set per feed.
            <a href="#feeds" className="inline-flex min-h-10 items-center gap-1 font-medium text-accent underline underline-offset-4">
              Open feeds
            </a>
          </p>

          {(look.pending || look.before) && (
            <div className="sticky bottom-[calc(var(--tabbar-h,0px)+env(safe-area-inset-bottom)+0.5rem)] z-[6] flex flex-wrap items-center justify-end gap-2 rounded-md border border-edge bg-raised p-2 shadow-float @3xl:hidden">
              {look.pending && (
                <p className="min-w-0 flex-1 truncate pl-2 text-sm font-medium text-text">
                  {look.editing ? "" : `${findFace(look.look.face).name}, `}
                  {look.themeName(look.look.theme)}
                </p>
              )}
              <LookActions look={look} held={held} />
            </div>
          )}
        </>
      )}
    </section>
  );
}
