"use client";

import { useCallback, useState, type ReactNode } from "react";
import { Badge, Button, InfoTip, Segmented, StatusPill, Switch } from "@/components/ui";
import { useConfig } from "@/components/settings/use-config";
import { cydFace, FACE_LIST, findFace } from "@/lib/faces";
import { GLOSSARY } from "@/lib/glossary";
import { bezel } from "@/lib/theme";
import { cn } from "@/lib/utils";
import { CydScreen, PHONE, PhoneScreen } from "./face-canvas";
import { useInView } from "./use-in-view";
import { isAdapted, type LookApi } from "./use-look";
import type { Readings } from "./use-readings";

export type StageView = "landscape" | "portrait" | "cyd";

/** Tallest the picture gets, so the gallery under it stays in reach. */
const MAX_H: Record<StageView, number> = { landscape: 270, portrait: 400, cyd: 300 };

/** Fits a true-size screen into the width there is. */
function Fitted({ w, h, maxH, frame, label, children }: { w: number; h: number; maxH: number; frame: string; label: string; children: ReactNode }) {
  const [width, setWidth] = useState(0);
  const measure = useCallback((el: HTMLDivElement | null) => {
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const scale = Math.min((width - 12) / w, maxH / h, 1.5);
  return (
    <div ref={measure} className="flex w-full justify-center" style={{ minHeight: 120 }}>
      {/* Holds the picture's place until it is measured, so what is below does not jump. */}
      {width === 0 && <div className="w-full" style={{ aspectRatio: `${w} / ${h}`, maxHeight: Math.min(maxH, h * 1.5) + 12 }} />}
      {width > 0 && (
        <div className={cn("shrink-0 border p-[5px]", frame)} style={{ background: bezel.shell, borderColor: bezel.border }}>
          <div role="img" aria-label={label} className="relative overflow-hidden rounded-[4px]" style={{ width: w * scale, height: h * scale }}>
            <div inert className="absolute top-0 left-0 origin-top-left" style={{ width: w, height: h, transform: `scale(${scale})` }}>
              {children}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/** The look being tried on, as one of the screens would show it. */
export function StagePicture({ look, readings, view, reduced }: { look: LookApi; readings: Readings; view: StageView; reduced: boolean }) {
  const { title, orientation } = useConfig();
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  const seen = useInView(el, "100px");
  const name = `${findFace(look.look.face).name} in ${look.themeName(look.look.theme)}`;
  const lying = orientation === "landscape";
  const size = view === "cyd" ? (lying ? { w: 320, h: 240 } : { w: 240, h: 320 }) : PHONE[view];
  return (
    <div ref={setEl}>
      <Fitted {...size} maxH={MAX_H[view]} frame={view === "cyd" ? "rounded-[10px]" : "rounded-[14px]"} label={`Preview of ${name} on the ${view === "cyd" ? "CYD" : "phone"}`}>
        {seen &&
          readings.feeds.length > 0 &&
          (view === "cyd" ? (
            <CydScreen face={look.stage.face} feeds={readings.feeds} spec={look.stage.cydSpec} base={readings.payload} />
          ) : (
            <PhoneScreen
              key={view}
              face={look.stage.face}
              feeds={readings.feeds}
              spec={look.stage.spec}
              title={(title || "USAGE MONITOR").toUpperCase()}
              time={readings.payload?.t}
              landscape={view === "landscape"}
              reduced={reduced}
            />
          ))}
      </Fitted>
    </div>
  );
}

export function StageControls({ view, onView, readings, sample, onSample }: { view: StageView; onView: (v: StageView) => void; readings: Readings; sample: boolean; onSample: (on: boolean) => void }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
      <Segmented
        label="Preview on"
        hideLabel
        value={view}
        onValueChange={onView}
        options={[
          { value: "landscape", label: "Phone, wide" },
          { value: "portrait", label: "Phone, tall" },
          { value: "cyd", label: "CYD" },
        ]}
      />
      {readings.hasOwn ? (
        <Switch label="Sample readings" checked={sample} onCheckedChange={onSample} />
      ) : (
        readings.sample && <p className="text-[0.8125rem] text-dim">Sample readings. Yours show here once a feed reports.</p>
      )}
    </div>
  );
}

/** Apply and Revert, or what is on the screens and the way back. */
export function LookActions({ look, held }: { look: LookApi; held: boolean }) {
  if (look.pending) {
    return (
      <>
        <Button variant="quiet" onClick={look.revert} disabled={look.busy}>
          Revert
        </Button>
        <Button variant="primary" icon="check" busy={look.busy} onClick={() => void look.apply()}>
          {held ? "Save look" : look.editing ? "Save and apply" : "Apply"}
        </Button>
      </>
    );
  }
  const { before } = look;
  if (!before) return null;
  return (
    <Button variant="secondary" busy={look.busy} onClick={() => void look.apply(before)} className="min-w-0 max-w-full">
      <span className="truncate">
        Back to {findFace(before.face).name}, {look.themeName(before.theme)}
      </span>
    </Button>
  );
}

/** Says what is being previewed, where it will show, and what the CYD makes of it. */
export function StageInfo({ look, held }: { look: LookApi; held: boolean }) {
  const face = findFace(look.look.face);
  const palette = look.themeName(look.look.theme);
  const was = findFace(look.stored.face).name;
  const adapted = isAdapted(look.look.theme, face.key);
  const cydAdapted = !adapted && isAdapted(look.look.theme, cydFace(face.key));
  return (
    <div className="flex min-w-0 flex-col items-start gap-3">
      <div aria-live="polite">
        {look.pending ? <StatusPill state="stale">Preview, not applied</StatusPill> : <StatusPill state="ok">{held ? "Saved look" : "On your screens"}</StatusPill>}
        <h2 className="mt-2 font-heading text-2xl leading-tight font-semibold text-text">{face.name}</h2>
        <p className="mt-0.5 text-base text-text">in {palette}</p>
      </div>
      <p className="text-sm text-dim">{face.pitch}</p>
      <div className="text-sm text-dim">
        {face.cyd ? "Your phone and the " : "On the phone. The "}
        <InfoTip term={GLOSSARY.cyd.term}>
          {GLOSSARY.cyd.text} It draws {FACE_LIST.filter((f) => f.cyd).length} of the {FACE_LIST.length} faces, and Classic for the others.
        </InfoTip>
        {face.cyd ? " both draw this face." : " shows Classic instead, in matching colours."}
      </div>
      {(adapted || cydAdapted) && (
        <div className="flex flex-col items-start gap-1.5 text-sm text-dim">
          <Badge icon="info">Adapted palette</Badge>
          <p>
            {palette} is dark ink on a pale card. {adapted ? `${face.name} writes` : "On the CYD, Classic writes"} straight on the background, so {adapted ? "it" : "the CYD"} gets a matching dark version.
          </p>
        </div>
      )}
      {look.failed && (
        <p role="alert" className="text-sm text-crit">
          That was not saved. Your screens still show {was}. Check the message at the top, then try again.
        </p>
      )}
    </div>
  );
}
