"use client";

import Link from "next/link";
import { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, type KeyboardEvent, type Ref } from "react";
import { fetchSession } from "@/components/auth/session";
import { DisplayThemeProvider } from "@/components/display-theme";
import { backdrop, chromeSpec } from "@/components/phone-chrome";
import { FaceStage } from "@/components/phone/face-stage";
import { useElementSize } from "@/components/phone/use-element-size";
import { Button, IconButton } from "@/components/ui/button";
import { Select } from "@/components/ui/field";
import { Switch } from "@/components/ui/choice";
import { Icon } from "@/components/ui/icon";
import type { MotionOptions } from "@/components/use-motion";
import { FACE_LIST, findFace } from "@/lib/faces";
import { defaultTheme, paletteSpec, resolveLook, selectFeeds, SERVER_THEME, serverFace, type PhoneLook } from "@/lib/phone-look";
import { faceColorways, findThemePreset, THEME_PRESETS, type ThemeSpec } from "@/lib/theme";
import type { DevicePayload } from "@/lib/types";
import { cn } from "@/lib/utils";

const AT_REST: MotionOptions = { snap: true, selfTest: false, startAt: null };
const GAP = 16;
const ROTATE = [
  { value: "0", label: "Never" },
  { value: "10", label: "Every 10 seconds" },
  { value: "20", label: "Every 20 seconds" },
  { value: "30", label: "Every 30 seconds" },
  { value: "60", label: "Every minute" },
  { value: "300", label: "Every 5 minutes" },
];

type Props = {
  payload: DevicePayload;
  look: PhoneLook;
  /** The box a face gets on this phone, so a preview is the real thing made smaller. */
  stage: { w: number; h: number };
  fontEpoch: number;
  onSave: (patch: PhoneLook) => void;
  /** The server's look changed: read it again. */
  onServerChanged: () => void;
  onClose: () => void;
};

/**
 * Choosing this phone's look: swipe through the faces, each drawn from the live
 * readings, and pick a palette. Nothing is kept until one of the buttons at the
 * bottom is pressed. The picker itself wears the look being tried.
 */
export function LookPicker({ payload, look, stage, fontEpoch, onSave, onServerChanged, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const start = useMemo(() => resolveLook(look, payload), [look, payload]);
  const [face, setFace] = useState(start.face);
  // The palette picked for each face tried, so swiping away and back keeps it.
  const [themes, setThemes] = useState<Record<string, string>>({ [start.face]: start.theme });
  const [feeds, setFeeds] = useState(look.feeds);
  const [rotate, setRotate] = useState(look.rotate ?? 0);
  const [chrome, setChrome] = useState(look.chrome ?? "on");
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const themeOf = (key: string) => themes[key] ?? defaultTheme(key, payload);
  const theme = themeOf(face);
  const specs = useMemo(
    () => Object.fromEntries(FACE_LIST.map((f) => [f.key, paletteSpec(themes[f.key] ?? defaultTheme(f.key, payload), f.key, payload)])),
    // The palettes only depend on the payload's look, not on its readings.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [themes, payload.fc, payload.th, payload.ph],
  );
  const spec = specs[face];
  const roster = payload.f;
  const shown = useMemo(() => selectFeeds(roster, feeds).slice(0, 8), [roster, feeds]);
  const index = FACE_LIST.findIndex((f) => f.key === face);

  useEffect(() => {
    const el = dialog.current;
    if (!el) return;
    if (!el.open) el.showModal();
    return () => el.close();
  }, []);

  useEffect(() => {
    let live = true;
    void fetchSession().then((session) => {
      if (live) setSignedIn(session.kind === "signed-in");
    });
    return () => {
      live = false;
    };
  }, []);

  const strip = useRef<StripHandle>(null);
  const onKeyDown = (event: KeyboardEvent) => {
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    // Arrows inside a control belong to that control.
    if (step === 0 || (event.target as Element).closest("select, input, [role=radiogroup]")) return;
    event.preventDefault();
    strip.current?.go(index + step);
  };

  const extras = (): PhoneLook => ({ feeds, rotate: rotate || undefined, chrome: chrome === "off" ? "off" : undefined });

  const saveHere = () => {
    onSave({ face, theme, ...extras() });
    onClose();
  };
  const follow = () => {
    onSave({ face: undefined, theme: undefined, ...extras() });
    onClose();
  };
  const saveEverywhere = async () => {
    setSaving(true);
    setProblem(null);
    try {
      const res = await fetch("/api/config", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ face, ...(theme === SERVER_THEME ? {} : { theme }) }),
        signal: AbortSignal.timeout(15_000),
      });
      if (res.status === 401) {
        setSignedIn(false);
        throw new Error("The sign-in ran out. Sign in on the dashboard, then try again.");
      }
      const answer = (await res.json().catch(() => null)) as { error?: string; look?: { face?: string } } | null;
      if (!res.ok) throw new Error(answer?.error ?? `The server answered with status ${res.status}.`);
      onServerChanged();
      // A programme in Settings may be choosing the look right now; then this phone would not show what was just picked.
      if (answer?.look?.face !== undefined && answer.look.face !== face) {
        throw new Error("Saved, but a programme in Settings is choosing the look right now. Turn it off there to see this one.");
      }
      onSave({ face: undefined, theme: undefined, ...extras() });
      onClose();
    } catch (error) {
      const known = error instanceof Error && error.name === "Error";
      setProblem(known ? error.message : "The server did not answer. Nothing was changed.");
    } finally {
      setSaving(false);
    }
  };

  const own = look.face !== undefined || look.theme !== undefined;

  return (
    <DisplayThemeProvider theme={spec}>
      <dialog
        ref={dialog}
        aria-label="The look of this phone"
        onCancel={(event) => {
          event.preventDefault();
          onClose();
        }}
        onKeyDown={onKeyDown}
        className="fixed inset-0 m-0 h-dvh max-h-none w-screen max-w-none overflow-hidden border-0 bg-bg p-0 font-sans text-text outline-none"
      >
        <div className="flex h-full flex-col pt-[env(safe-area-inset-top)] pr-[env(safe-area-inset-right)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] landscape:flex-row">
          <FaceStrip
            ref={strip}
            index={index}
            onIndex={(i) => setFace(FACE_LIST[i].key)}
            stage={stage}
            specs={specs}
            feeds={shown}
            fontEpoch={fontEpoch}
          />

          <section className="flex min-h-0 flex-col border-line bg-panel max-h-[52%] shrink-0 border-t landscape:max-h-none landscape:w-[min(23rem,42%)] landscape:border-t-0 landscape:border-l">
            <header className="flex items-start gap-2 pt-3 pr-2 pl-4">
              <div className="min-w-0 flex-1" aria-live="polite">
                <h2 className="font-heading text-xl leading-tight font-semibold">{findFace(face).name}</h2>
                <p className="mt-0.5 text-[0.8125rem] leading-snug text-dim">{findFace(face).pitch}</p>
              </div>
              <span className="t-num pt-1.5 text-xs whitespace-nowrap text-dim">
                {index + 1} of {FACE_LIST.length}
              </span>
              <IconButton icon="close" label="Close without changing anything" onClick={onClose} className="-mt-1" />
            </header>

            <div className="min-h-0 flex-1 overflow-y-auto px-4 pt-3 pb-4">
              <Palettes face={face} value={theme} payload={payload} onPick={(key) => setThemes((prev) => ({ ...prev, [face]: key }))} />

              {roster.length > 1 && (
                <fieldset className="mt-5">
                  <legend className="text-sm font-semibold">Plans on this phone</legend>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {roster.map((feed) => {
                      const on = !feeds || shown.some((f) => f.id === feed.id);
                      const last = on && shown.length === 1;
                      return (
                        <button
                          key={feed.id}
                          type="button"
                          aria-pressed={on}
                          disabled={last}
                          title={last ? "At least one plan stays on" : undefined}
                          onClick={() => {
                            const next = roster.filter((f) => (f.id === feed.id ? !on : !feeds || shown.some((s) => s.id === f.id))).map((f) => f.id);
                            setFeeds(next.length === roster.length ? undefined : next);
                          }}
                          className={cn(
                            "flex h-10 cursor-pointer items-center gap-1.5 rounded-sm border px-3 text-[0.8125rem] disabled:cursor-default",
                            on ? "border-focus bg-soft-accent text-text" : "border-edge text-dim",
                          )}
                        >
                          <Icon name={on ? "check" : "plus"} size={14} />
                          {feed.n}
                        </button>
                      );
                    })}
                  </div>
                </fieldset>
              )}
              {shown.length > 1 && (
                <div className="mt-5">
                  <Select
                    label="Take turns"
                    hint="Shows all plans, then each one on its own."
                    value={ROTATE.some((r) => r.value === String(rotate)) ? String(rotate) : "custom"}
                    options={ROTATE.some((r) => r.value === String(rotate)) ? ROTATE : [...ROTATE, { value: "custom", label: `Every ${rotate} seconds` }]}
                    onValueChange={(v) => {
                      if (v !== "custom") setRotate(Number(v));
                    }}
                  />
                </div>
              )}
              <div className="mt-5">
                <Switch label="Header and footer" hint="Off leaves only the face. Tap it for the controls." checked={chrome !== "off"} onCheckedChange={(on) => setChrome(on ? "on" : "off")} />
              </div>
            </div>

            <footer className="border-t border-line px-4 py-3">
              {problem && (
                <p role="alert" className="mb-2 flex gap-2 text-[0.8125rem] leading-snug text-crit">
                  <Icon name="crit" size={16} className="mt-0.5" />
                  {problem}
                </p>
              )}
              <div className="flex flex-wrap gap-2">
                <Button variant="primary" className="flex-1" onClick={saveHere}>
                  Use on this phone
                </Button>
                {signedIn ? (
                  <Button className="flex-1" busy={saving} onClick={() => void saveEverywhere()}>
                    {saving ? "Saving" : "Use everywhere"}
                  </Button>
                ) : null}
              </div>
              <div className="mt-1 flex min-h-10 flex-wrap items-center justify-between gap-x-4 text-[0.8125rem] text-dim">
                {own ? (
                  <button type="button" onClick={follow} className="min-h-10 cursor-pointer text-text underline underline-offset-3">
                    Follow the server again
                  </button>
                ) : (
                  <span className="max-[42rem]:landscape:hidden">Follows the server now</span>
                )}
                {signedIn === false && (
                  <Link href="/" className="flex min-h-10 items-center underline underline-offset-3">
                    Sign in to change all screens
                  </Link>
                )}
              </div>
            </footer>
          </section>
        </div>
      </dialog>
    </DisplayThemeProvider>
  );
}

type StripHandle = { go: (index: number) => void };

/** The faces side by side, one snapped to the middle. Only it and its neighbours are drawn: an old phone cannot run eighteen. */
function FaceStrip({ ref, index, onIndex, stage, specs, feeds, fontEpoch }: {
  ref: Ref<StripHandle>;
  index: number;
  onIndex: (index: number) => void;
  stage: { w: number; h: number };
  specs: Record<string, ThemeSpec>;
  feeds: DevicePayload["f"];
  fontEpoch: number;
}) {
  const [box, size] = useElementSize<HTMLDivElement>();
  const scroller = useRef<HTMLDivElement | null>(null);
  const scale = Math.min((size.h - 32) / stage.h, (size.w * 0.82) / stage.w, 1);
  const ready = scale > 0 && Number.isFinite(scale);
  const w = Math.round(stage.w * scale);
  const h = Math.round(stage.h * scale);
  const pitch = w + GAP;
  const at = useRef(index);

  // The picked face stays in the middle when the strip appears and when the phone is turned.
  useEffect(() => {
    if (ready) scroller.current?.scrollTo({ left: at.current * pitch, behavior: "instant" });
  }, [ready, pitch]);

  const go = useCallback(
    (i: number) => {
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      const target = Math.min(FACE_LIST.length - 1, Math.max(0, i));
      scroller.current?.scrollTo({ left: target * pitch, behavior: reduce ? "instant" : "smooth" });
    },
    [pitch],
  );
  useImperativeHandle(ref, () => ({ go }), [go]);

  return (
    <div ref={box} className="relative min-h-0 min-w-0 flex-1">
      {ready && (
        <div
          ref={scroller}
          tabIndex={0}
          role="group"
          aria-label="Faces. Use the left and right arrow keys."
          onScroll={(event) => {
            const i = Math.min(FACE_LIST.length - 1, Math.max(0, Math.round(event.currentTarget.scrollLeft / pitch)));
            if (i === at.current) return;
            at.current = i;
            onIndex(i);
          }}
          className="flex h-full snap-x snap-mandatory items-center overflow-x-auto overflow-y-hidden overscroll-contain [scrollbar-width:none] focus-visible:outline-2 focus-visible:-outline-offset-2"
          style={{ gap: GAP, paddingInline: (size.w - w) / 2 }}
        >
          {FACE_LIST.map((item, i) => {
            const spec = specs[item.key];
            const near = Math.abs(i - index) <= 1;
            return (
              <div
                key={item.key}
                onClick={() => go(i)}
                className={cn(
                  "relative shrink-0 snap-center overflow-hidden rounded-md transition-opacity duration-200 motion-reduce:transition-none",
                  i === index ? "shadow-float outline-2 outline-focus" : "cursor-pointer opacity-55",
                )}
                style={{ width: w, height: h, background: backdrop(chromeSpec(spec)) }}
              >
                {near && (
                  <div
                    inert
                    aria-hidden="true"
                    className="pointer-events-none absolute top-0 left-0 origin-top-left"
                    style={{ width: stage.w, height: stage.h, transform: `scale(${scale})`, fontFamily: "var(--font-lcd)", color: spec.text }}
                  >
                    <FaceStage
                      face={item.key}
                      focus={null}
                      onFocus={() => undefined}
                      feeds={feeds}
                      spec={spec}
                      width={stage.w}
                      height={stage.h}
                      offline={false}
                      ambient="off"
                      motion={AT_REST}
                      fontEpoch={fontEpoch}
                    />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
      {index > 0 && <IconButton icon="chevron-left" label="Previous face" onClick={() => go(index - 1)} className="absolute top-1/2 left-2 -translate-y-1/2 border border-edge bg-raised text-text max-sm:hidden" />}
      {index < FACE_LIST.length - 1 && (
        <IconButton icon="chevron-right" label="Next face" onClick={() => go(index + 1)} className="absolute top-1/2 right-2 -translate-y-1/2 border border-edge bg-raised text-text max-sm:hidden" />
      )}
    </div>
  );
}

/** The server's palette, the face's own colorways, then the classic five. */
function Palettes({ face, value, payload, onPick }: { face: string; value: string; payload: DevicePayload; onPick: (key: string) => void }) {
  const list = [
    { key: SERVER_THEME, name: serverFace(payload) === face ? "As the server" : "Server colours" },
    ...faceColorways(face).map(({ key, name }) => ({ key, name })),
    ...THEME_PRESETS.map(({ key, name }) => ({ key, name })),
  ];
  // Another face's colorway can only come from the address; it stays on offer.
  const other = list.some((p) => p.key === value) ? undefined : findThemePreset(value);
  if (other) list.push({ key: value, name: other.name });
  return (
    <fieldset>
      <legend className="text-sm font-semibold">Palette</legend>
      <div className="mt-2 grid grid-cols-[repeat(auto-fill,minmax(5.25rem,1fr))] gap-2">
        {list.map(({ key, name }) => {
          const spec = paletteSpec(key, face, payload);
          const on = key === value;
          return (
            <label key={key} className="group relative flex cursor-pointer flex-col gap-1">
              <input type="radio" name="phone-palette" value={key} checked={on} onChange={() => onPick(key)} className="peer absolute inset-0 cursor-pointer opacity-0" />
              <span
                aria-hidden="true"
                className={cn(
                  "flex h-10 items-center gap-1 rounded-sm border border-edge px-2 peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-focus",
                  on && "ring-2 ring-focus",
                )}
                style={{ background: `linear-gradient(90deg, ${spec.bg} 50%, ${spec.panel} 50%)` }}
              >
                {[spec.glow, spec.accent, spec.warn, spec.crit].map((color, i) => (
                  <span key={i} className="h-5 flex-1 rounded-[2px]" style={{ background: color }} />
                ))}
              </span>
              <span className={cn("flex items-center gap-1 text-xs leading-tight", on ? "font-semibold text-text" : "text-dim")}>
                {on && <Icon name="check" size={12} />}
                {name}
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
