"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AuthGate } from "@/components/auth-gate";
import { AppShell } from "@/components/site-nav";
import { Button, Card, CardHeader, CopyButton, Disclosure, Icon, IconButton, Segmented, Select, Slider, Switch } from "@/components/ui";
import { FACE_LIST } from "@/lib/faces";
import { faceColorways, THEME_PRESETS } from "@/lib/theme";
import type { SavedTheme } from "@/lib/types";
import { cn } from "@/lib/utils";
import { BACKDROPS, drawBackdrop, type Backdrop } from "./backdrop-art";
import { CALLOUT_MS, Overlay } from "./overlay";
import {
  ALIGNS,
  buildQuery,
  CANVASES,
  croppedSource,
  defaultOptions,
  FEEDS_MAX,
  LAYOUTS,
  paletteParam,
  parseOptions,
  pickFeeds,
  ROTATE_DEFAULT,
  SAFE_MARGIN,
  stageZoom,
  type Align,
  type Canvas,
  type Layout,
  type OverlayOptions,
} from "./options";
import type { Callout } from "./reading";
import { SAMPLE_FEEDS, samplePayload, trial } from "./sample";
import { useOverlayFeed } from "./use-overlay-feed";

const LAYOUT_INFO: Record<Layout, { name: string; about: string }> = {
  bar: { name: "Bar", about: "Every plan side by side across the lower third." },
  rail: { name: "Rail", about: "A side column with every limit of every plan." },
  corner: { name: "Corner", about: "A small card that shows one plan at a time." },
  ticker: { name: "Ticker", about: "A thin strip that scrolls past, edge to edge." },
  meter: { name: "Meter", about: "One big gauge, for a starting screen or a challenge." },
};
/** The overlay's footprint on a 32 by 18 picture. */
const LAYOUT_MARKS: Record<Layout, ReactNode> = {
  bar: [2, 9, 16, 23].map((x) => <rect key={x} x={x} y={13} width={6} height={3} />),
  rail: [3, 7, 11].map((y) => <rect key={y} x={23} y={y} width={7} height={3} />),
  corner: <rect x={21} y={11.5} width={9} height={4.5} />,
  ticker: <rect x={0} y={14} width={32} height={2} />,
  meter: <circle cx={7.5} cy={10.5} r={5} fill="none" stroke="currentColor" strokeWidth={2} strokeDasharray="1.6 0.7" />,
};
const ALIGN_LABEL: Record<Align, string> = {
  top: "Top",
  bottom: "Bottom",
  left: "Left, centred",
  right: "Right, centred",
  center: "Centre",
  "top-left": "Top left",
  "top-right": "Top right",
  "bottom-left": "Bottom left",
  "bottom-right": "Bottom right",
};
const CANVAS_LABEL: Record<Canvas, string> = { "1080": "1080p", "1440": "1440p", "2160": "4K" };
const SAVED_KEY = "overlay-studio";

type Setup = { options: OverlayOptions; crop: boolean };

function savedSetup(): Setup {
  try {
    const saved = JSON.parse(localStorage.getItem(SAVED_KEY) ?? "null") as { query?: unknown; crop?: unknown } | null;
    if (typeof saved?.query === "string") {
      const options = parseOptions(Object.fromEntries(new URLSearchParams(saved.query)));
      return { options, crop: saved.crop === true };
    }
  } catch {
    // Nothing usable remembered: start from the default.
  }
  return { options: defaultOptions(), crop: false };
}

function LayoutPicker({ value, onChange }: { value: Layout; onChange: (layout: Layout) => void }) {
  return (
    <fieldset>
      <legend className="mb-1.5 text-sm font-medium text-text">Layout</legend>
      <div className="grid grid-cols-5 gap-2">
        {LAYOUTS.map((key) => (
          <label
            key={key}
            className={cn(
              "flex cursor-pointer flex-col items-center gap-1.5 rounded-sm border p-1.5 pb-2 text-xs font-medium transition-colors has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-focus",
              key === value ? "border-primary bg-soft-ok text-text" : "border-edge text-dim hover:bg-hover hover:text-text",
            )}
          >
            <input type="radio" name="overlay-layout" className="sr-only" checked={key === value} onChange={() => onChange(key)} aria-describedby="layout-about" />
            <svg viewBox="0 0 32 18" className={cn("w-full rounded-[3px] bg-well", key === value ? "text-glow" : "text-dim")} fill="currentColor" aria-hidden="true">
              {LAYOUT_MARKS[key]}
            </svg>
            {LAYOUT_INFO[key].name}
          </label>
        ))}
      </div>
      <p id="layout-about" className="mt-2 text-[0.8125rem] text-dim">
        {LAYOUT_INFO[value].about}
      </p>
    </fieldset>
  );
}

type FeedChoice = { id: string; name: string };

/** Which feeds, in which order. Until something is changed the overlay follows the display. */
function FeedPicker({ roster, options, onChange }: { roster: { subs: FeedChoice[]; all: FeedChoice[] }; options: OverlayOptions; onChange: (feeds: string[]) => void }) {
  const own = options.feeds.length > 0;
  const shown: FeedChoice[] = own ? options.feeds.map((id) => roster.all.find((f) => f.id === id) ?? { id, name: id }) : roster.subs;
  const hidden = roster.all.filter((f) => !shown.some((s) => s.id === f.id));
  const ids = shown.map((f) => f.id);
  const move = (i: number, by: number) => {
    const next = [...ids];
    [next[i], next[i + by]] = [next[i + by], next[i]];
    onChange(next);
  };
  const single = options.layout === "meter" && options.rotate === 0;
  return (
    <div role="group" aria-labelledby="feeds-label">
      <div className="flex min-h-8 items-center justify-between gap-3">
        <h3 id="feeds-label" className="text-sm font-medium text-text">
          Plans
        </h3>
        {own && (
          <Button size="sm" variant="quiet" icon="refresh" onClick={() => onChange([])}>
            Follow the display
          </Button>
        )}
      </div>
      <p className="mb-2 text-[0.8125rem] text-dim">
        {single
          ? own
            ? "The meter shows the first one. Give it turns to show them all."
            : "The meter picks the plan closest to its limit. Change the list to choose one yourself."
          : own
            ? "Your own list and order, for this overlay only."
            : "Follows the display: the same plans in the same order."}
      </p>
      <ul className="divide-y divide-line rounded-sm border border-line">
        {shown.map((f, i) => (
          <li key={f.id} className="flex min-h-11 items-center gap-1 pr-1 pl-3">
            <span className="min-w-0 flex-1 truncate text-sm">{f.name}</span>
            <IconButton icon="chevron-up" label={`Move ${f.name} up`} size="sm" disabled={i === 0} onClick={() => move(i, -1)} />
            <IconButton icon="chevron-down" label={`Move ${f.name} down`} size="sm" disabled={i === shown.length - 1} onClick={() => move(i, 1)} />
            <IconButton icon="close" label={`Leave out ${f.name}`} size="sm" disabled={shown.length === 1} onClick={() => onChange(ids.filter((id) => id !== f.id))} />
          </li>
        ))}
        {shown.length === 0 && <li className="px-3 py-2.5 text-sm text-dim">The display has no plans yet, so the overlay stays empty.</li>}
      </ul>
      {hidden.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-2">
          {hidden.map((f) => (
            <Button key={f.id} size="sm" icon="plus" disabled={ids.length >= FEEDS_MAX} aria-label={`Add ${f.name}`} onClick={() => onChange([...ids, f.id])}>
              {f.name}
            </Button>
          ))}
        </div>
      )}
    </div>
  );
}

function BackdropCanvas({ kind, w, h }: { kind: Backdrop; w: number; h: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current?.getContext("2d");
    if (c) drawBackdrop(c, kind, 1920, 1080);
  }, [kind]);
  return <canvas ref={ref} width={1920} height={1080} aria-hidden="true" className="absolute inset-0" style={{ width: w, height: h }} />;
}

/** The element's width, live. */
function useWidth(): [(el: HTMLElement | null) => void, number] {
  const [el, setEl] = useState<HTMLElement | null>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    if (!el) return;
    const measure = () => el.clientWidth > 0 && setWidth(el.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [el]);
  return [setEl, width];
}

/** True when a visitor without a session is refused, which is what DEVICE_TOKEN does; null until known. */
function useNeedsToken(): boolean | null {
  const [needs, setNeeds] = useState<boolean | null>(null);
  useEffect(() => {
    const stop = new AbortController();
    fetch("/api/device", { credentials: "omit", cache: "no-store", signal: stop.signal })
      .then((res) => setNeeds(res.status === 401))
      .catch(() => undefined);
    return () => stop.abort();
  }, []);
  return needs;
}

function useSavedThemes(): SavedTheme[] {
  const [themes, setThemes] = useState<SavedTheme[]>([]);
  useEffect(() => {
    const stop = new AbortController();
    fetch("/api/config", { cache: "no-store", signal: stop.signal })
      .then(async (res) => {
        const body = (await res.json()) as { savedThemes?: SavedTheme[] };
        if (res.ok && Array.isArray(body.savedThemes)) setThemes(body.savedThemes);
      })
      .catch(() => undefined);
    return () => stop.abort();
  }, []);
  return themes;
}

type Trial = { feedId: string; kind: Callout["kind"]; after: boolean };
const TRIAL_LEAD_MS = 900;

function Studio() {
  const [{ options, crop }, setSetup] = useState<Setup>(savedSetup);
  const [backdrop, setBackdrop] = useState<Backdrop>("busy");
  const [view, setView] = useState<"fit" | "actual">("fit");
  const [sample, setSample] = useState(false);
  const [test, setTest] = useState<Trial | null>(null);
  const [run, setRun] = useState(0);
  const [box, setBox] = useState({ w: 0, h: 0 });
  const [frameRef, frameW] = useWidth();
  const scroller = useRef<HTMLDivElement>(null);
  const testTimers = useRef<number[]>([]);
  const feed = useOverlayFeed();
  const needsToken = useNeedsToken();
  const savedThemes = useSavedThemes();

  const set = useCallback((patch: Partial<OverlayOptions>) => setSetup((s) => ({ ...s, options: { ...s.options, ...patch } })), []);
  const setLayout = (layout: Layout) =>
    setSetup((s) => ({
      ...s,
      options: {
        ...s.options,
        layout,
        align: ALIGNS[layout].includes(s.options.align) ? s.options.align : ALIGNS[layout][0],
        rotate: ROTATE_DEFAULT[layout],
      },
    }));

  const query = buildQuery(options);
  useEffect(() => {
    try {
      localStorage.setItem(SAVED_KEY, JSON.stringify({ query, crop }));
    } catch {
      // Private mode: the choices last as long as the page.
    }
  }, [query, crop]);

  const empty = feed.payload !== null && pickFeeds(feed.payload.f, options.feeds, feed.payload.demo === 1).length === 0;
  const invented = sample || empty;
  const base = useMemo(() => (invented ? samplePayload(feed.payload) : feed.payload), [invented, feed.payload]);
  const payload = useMemo(() => (base && test ? trial(base, test.feedId, test.kind, test.after) : base), [base, test]);
  const shownOptions = useMemo(() => (invented && !sample ? { ...options, feeds: [] } : options), [invented, sample, options]);
  const picked = payload ? pickFeeds(payload.f, shownOptions.feeds, payload.demo === 1) : [];

  const tryCallout = (kind: Callout["kind"]) => {
    testTimers.current.forEach((id) => window.clearTimeout(id));
    const best = picked.reduce((a, f) => (f.p > a.p ? f : a), picked[0]);
    const target = options.layout === "meter" && options.feeds.length === 0 ? best : picked[0];
    if (!target) return;
    // The step up to the starting value is not news, so it runs under a new number.
    setRun((n) => n + 1);
    setTest({ feedId: target.id, kind, after: false });
    testTimers.current = [
      window.setTimeout(() => setTest({ feedId: target.id, kind, after: true }), TRIAL_LEAD_MS),
      window.setTimeout(() => {
        setRun((n) => n + 1);
        setTest(null);
      }, TRIAL_LEAD_MS + CALLOUT_MS + 1000),
    ];
  };
  useEffect(() => {
    const timers = testTimers;
    return () => timers.current.forEach((id) => window.clearTimeout(id));
  }, []);

  // The overlay's own size, in 1080p pixels.
  const [boxEl, setBoxEl] = useState<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    if (!boxEl) return;
    const observer = new ResizeObserver(() => setBox({ w: boxEl.offsetWidth, h: boxEl.offsetHeight }));
    observer.observe(boxEl);
    return () => observer.disconnect();
  }, [boxEl]);

  const canvasKey = options.safe === "off" ? "1080" : options.safe;
  const canvas = CANVASES[canvasKey];
  const zoom = stageZoom(options, picked.map((f) => f.w.length));
  const source = crop && box.h > 0 ? croppedSource(box, zoom) : { w: canvas.w, h: canvas.h };
  // Edge-to-edge strips keep the canvas width; only their height is cropped.
  if (crop && options.layout === "ticker") source.w = canvas.w;
  const address = `${window.location.origin}/overlay?${crop ? buildQuery({ ...options, safe: "off", align: defaultOptions(options.layout).align, scale: Math.round(zoom * 1000) / 1000 }) : query}`;
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(window.location.hostname);

  const scale = view === "actual" || frameW === 0 ? 1 : frameW / canvas.w;
  // At actual size, start where the overlay is.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el || view !== "actual") return;
    const at = (low: string, high: string, room: number) => (options.align.includes(high) ? room : options.align.includes(low) ? 0 : room / 2);
    el.scrollTo({ left: at("left", "right", el.scrollWidth - el.clientWidth), top: at("top", "bottom", el.scrollHeight - el.clientHeight) });
  }, [view, options.align, options.layout, canvas, frameW]);

  const roster = useMemo(() => {
    const live = sample || !feed.payload?.f.length ? SAMPLE_FEEDS : feed.payload.f;
    const choice = (f: { id: string; n: string }) => ({ id: f.id, name: f.n });
    return { all: live.map(choice), subs: pickFeeds(live, [], feed.payload?.demo === 1).map(choice) };
  }, [sample, feed.payload]);

  const themes = useMemo(() => {
    const groups = [
      { label: "Follow the display", options: [{ value: "", label: "Same as the display" }] },
      { label: "Classic", options: THEME_PRESETS.map((t) => ({ value: t.key, label: t.name })) },
      ...FACE_LIST.map((f) => ({ label: f.name, options: faceColorways(f.key).map((c) => ({ value: c.key, label: `${f.name}: ${c.name}` })) })).filter((g) => g.options.length),
      ...(savedThemes.length ? [{ label: "Yours", options: savedThemes.map((t) => ({ value: paletteParam(t.roles), label: t.name })) }] : []),
    ];
    const known = groups.some((g) => g.options.some((o) => o.value === options.theme));
    return known ? groups : [...groups, { label: "In this address", options: [{ value: options.theme, label: "Your own palette" }] }];
  }, [savedThemes, options.theme]);

  const turns = options.layout === "corner" || options.layout === "ticker" || options.layout === "meter";
  return (
    <AppShell
      title={feed.payload?.hdr}
      wire={feed.payload?.th}
      heading="Stream overlay"
      intro="Show your plan usage on a live stream. Choose a look, then paste the address into OBS as a browser source."
      actions={
        <Button variant="quiet" icon="refresh" onClick={() => setSetup({ options: defaultOptions(options.layout), crop: false })}>
          Start over
        </Button>
      }
    >
      <div className="grid items-start gap-6 lg:grid-cols-[21rem_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-4 lg:sticky lg:top-4 lg:order-2">
          <Card pad="none" className="overflow-hidden">
            <div ref={frameRef} className="relative">
              <div
                ref={scroller}
                role="region"
                aria-label="Preview"
                tabIndex={view === "actual" ? 0 : -1}
                className={cn("relative bg-well", view === "actual" ? "overflow-auto" : "overflow-hidden")}
                style={{ aspectRatio: `${canvas.w} / ${canvas.h}` }}
              >
                <div className="relative" style={{ width: canvas.w * scale, height: canvas.h * scale }}>
                  <div className="absolute top-0 left-0 origin-top-left" style={{ width: canvas.w, height: canvas.h, transform: `scale(${scale})` }}>
                    <BackdropCanvas kind={backdrop} w={canvas.w} h={canvas.h} />
                    <Overlay payload={payload} live={feed.live || invented} options={shownOptions} run={run * 2 + (invented ? 1 : 0)} boxRef={setBoxEl} />
                    {crop && box.h > 0 && <CropFrame options={options} canvas={canvas} source={source} />}
                  </div>
                </div>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line p-3">
              <Segmented
                label="Picture behind it"
                hideLabel
                options={BACKDROPS.map((b) => ({ value: b, label: { busy: "Busy", bright: "Bright", dark: "Dark" }[b] }))}
                value={backdrop}
                onValueChange={setBackdrop}
              />
              <Segmented label="Preview size" hideLabel options={[{ value: "fit", label: "Fit" }, { value: "actual", label: "Actual size" }]} value={view} onValueChange={setView} />
              <Switch label="Sample numbers" checked={invented} disabled={empty && !sample} onCheckedChange={setSample} className="ml-auto" />
            </div>
          </Card>
          {feed.payload?.demo === 1 && !sample && (
            <p className="flex items-start gap-2 text-sm text-warn">
              <Icon name="warn" size={18} className="mt-0.5" />
              Demo mode is on in Settings, so the overlay shows made-up numbers on stream too.
            </p>
          )}

          <Card>
            <CardHeader title="Address for OBS" actions={<CopyButton value={address} label="Copy address" variant="primary" size="md" />} />
            <p className="t-num rounded-sm border border-line bg-well p-3 text-sm break-all select-all">{address}</p>
            <div className="mt-4 flex flex-wrap items-end gap-x-8 gap-y-3">
              <dl className="flex gap-x-8">
              {(["Width", "Height"] as const).map((name) => {
                const value = String(name === "Width" ? source.w : source.h);
                return (
                  <div key={name}>
                    <dt className="text-[0.8125rem] text-dim">{name}</dt>
                    <dd className="flex items-center gap-1">
                      <span className="t-num text-2xl leading-10">{value}</span>
                      <CopyButton value={value} label={`Copy ${name.toLowerCase()}`} iconOnly variant="quiet" />
                    </dd>
                  </div>
                );
              })}
              </dl>
              <p className="min-w-0 flex-1 basis-56 text-[0.8125rem] text-dim">
                {crop
                  ? "This fits the overlay as it is now. If you add plans later, come back for the new size."
                  : "The source covers the whole picture, so the overlay sits where the preview shows it."}
              </p>
            </div>
            {local && (
              <p className="mt-3 flex items-start gap-2 text-sm text-warn">
                <Icon name="warn" size={18} className="mt-0.5" />
                This address only works on this computer. If OBS runs on another one, open this page at the server&apos;s network address first.
              </p>
            )}
          </Card>
        </div>

        <div className="flex min-w-0 flex-col gap-4">
          <Card className="flex flex-col gap-6">
            <LayoutPicker value={options.layout} onChange={setLayout} />
            <FeedPicker roster={roster} options={options} onChange={(feeds) => set({ feeds })} />
          </Card>
          <Card className="flex flex-col gap-5">
            <h2 className="font-heading text-lg leading-snug font-semibold">Look</h2>
            <Select label="Colours" options={themes} value={options.theme} onValueChange={(theme) => set({ theme })} />
            <Segmented
              label="Backing"
              block
              hint={{ transparent: "Text is outlined so it reads on any picture.", soft: "A see-through panel behind everything.", solid: "A solid panel. The easiest to read." }[options.bg]}
              options={[
                { value: "transparent", label: "None" },
                { value: "soft", label: "Soft" },
                { value: "solid", label: "Solid" },
              ]}
              value={options.bg}
              onValueChange={(bg) => set({ bg })}
            />
            <Slider label="Size" min={60} max={200} step={5} value={Math.round(options.scale * 100)} onValueChange={(n) => set({ scale: n / 100 })} format={(v) => `${v}%`} />
            <Switch label="Plan names" hint="Off shows the limit's name instead, such as Week." checked={options.names} onCheckedChange={(names) => set({ names })} />
          </Card>
          <Card className="flex flex-col gap-5">
            <h2 className="font-heading text-lg leading-snug font-semibold">Place</h2>
            <Segmented
              label="Canvas"
              block
              hint="Your base canvas in OBS, under Settings, Video."
              options={(Object.keys(CANVASES) as Canvas[]).map((c) => ({ value: c, label: CANVAS_LABEL[c] }))}
              value={canvasKey}
              onValueChange={(safe) => set({ safe })}
            />
            <Segmented
              label="Source covers"
              block
              hint={crop ? "A small source you can drag anywhere." : `Keeps ${Math.round(SAFE_MARGIN * canvas.k)} pixels clear of the edge.`}
              options={[
                { value: "canvas", label: "Whole picture" },
                { value: "crop", label: "Just the overlay" },
              ]}
              value={crop ? "crop" : "canvas"}
              onValueChange={(v) => setSetup((s) => ({ ...s, crop: v === "crop" }))}
            />
            {!crop && <Select label="Position" options={ALIGNS[options.layout].map((a) => ({ value: a, label: ALIGN_LABEL[a] }))} value={options.align} onValueChange={(a) => set({ align: a as Align })} />}
          </Card>
          <Card className="flex flex-col gap-5">
            <h2 className="font-heading text-lg leading-snug font-semibold">Movement</h2>
            {options.layout === "meter" && (
              <Switch label="Take turns" hint="Show every plan, one after another." checked={options.rotate > 0} onCheckedChange={(on) => set({ rotate: on ? 10 : 0 })} />
            )}
            {turns && options.rotate > 0 && (
              <Slider label={options.layout === "ticker" ? "Scroll time per plan" : "Time per plan"} min={3} max={30} value={options.rotate} onValueChange={(rotate) => set({ rotate })} format={(v) => `${v} s`} />
            )}
            <Switch
              label="Callouts"
              hint="A short note when a plan passes its warning or critical line, or when a limit resets."
              checked={options.alerts}
              onCheckedChange={(alerts) => set({ alerts })}
            />
            {options.alerts && (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm text-dim">Try one:</span>
                <Button size="sm" icon="warn" onClick={() => tryCallout("warn")}>
                  Warning
                </Button>
                <Button size="sm" icon="crit" onClick={() => tryCallout("crit")}>
                  Critical
                </Button>
                <Button size="sm" icon="refresh" onClick={() => tryCallout("reset")}>
                  Reset
                </Button>
              </div>
            )}
            <Segmented
              label="Animation"
              block
              hint={options.motion === "auto" ? "Follows the reduced-motion setting of the computer OBS runs on." : options.motion === "full" ? "Always animates, whatever the computer's setting." : "Nothing moves. The ticker stands still and wraps."}
              options={[
                { value: "auto", label: "Auto" },
                { value: "full", label: "Always" },
                { value: "off", label: "Off" },
              ]}
              value={options.motion}
              onValueChange={(motion) => set({ motion })}
            />
          </Card>
        </div>
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader title="Add it to OBS" description="Needs OBS 31 or newer." />
          <ol className="flex list-decimal flex-col gap-2.5 pl-5 text-sm marker:text-dim">
            <li>In OBS, press + under Sources and choose Browser.</li>
            <li>Paste the address into URL, and type the width and height shown above.</li>
            <li>Leave the text in Custom CSS as it is{needsToken ? ", and add the token line below it" : ""}. Press OK.</li>
            <li>Drag the source above your game or camera in the list.</li>
          </ol>
          <p className="mt-4 text-sm text-dim">
            If the server restarts while you are live, the last numbers stay up with a clock mark and the time they were read, and update again on their own. If OBS itself starts while the server
            is off, select the source and press Refresh once the server is back.
          </p>
        </Card>
        <Privacy needsToken={needsToken} />
      </div>
    </AppShell>
  );
}

/** The cropped source's outline, where the overlay sits on the canvas. */
function CropFrame({ options, canvas, source }: { options: OverlayOptions; canvas: { w: number; h: number; k: number }; source: { w: number; h: number } }) {
  const at = (low: string, high: string, room: number, size: number, margin: number) =>
    options.align.includes(high) ? room - margin - size : options.align.includes(low) ? margin : (room - size) / 2;
  const margin = (SAFE_MARGIN - 6) * canvas.k;
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute"
      style={{
        left: at("left", "right", canvas.w, source.w, margin),
        top: at("top", "bottom", canvas.h, source.h, margin),
        width: source.w,
        height: source.h,
        outline: "3px dashed #fff",
        boxShadow: "0 0 0 3px #000",
      }}
    />
  );
}

const TOKEN_CSS = ':root { --device-token: "PASTE YOUR DEVICE_TOKEN HERE"; }';

function Privacy({ needsToken }: { needsToken: boolean | null }) {
  return (
    <Card>
      <CardHeader title="What viewers can see" />
      <p className="text-sm">
        Plan names, percentages and reset times: the same as the display on your desk. Dollar amounts, keys and accounts never reach the overlay, and API feeds stay off unless you add them.
      </p>
      {needsToken === true ? (
        <div className="mt-4 border-t border-line pt-4 text-sm">
          <h3 className="font-semibold">This server asks for a token</h3>
          <p className="mt-1 text-dim">
            DEVICE_TOKEN is set, so OBS has to send it. Do not put it in the address, where it would end up in logs. Add this line to the source&apos;s Custom CSS box instead, with your token between the
            quotes:
          </p>
          <div className="mt-3 flex items-start gap-2 rounded-sm border border-line bg-well p-3">
            <code className="t-num min-w-0 flex-1 text-sm break-words">{TOKEN_CSS}</code>
            <CopyButton value={TOKEN_CSS} label="Copy the line" iconOnly />
          </div>
          <ul className="mt-3 flex list-disc flex-col gap-1.5 pl-5 text-dim">
            <li>Use DEVICE_TOKEN, which can only read. Never use QUOTA_TOKEN, which can change settings.</li>
            <li>OBS saves it as plain text in your scene collection. Remove it before you share that file or show the source&apos;s settings on stream.</li>
            <li>The older overlay at /obs-treehouse-usage cannot send a token and shows LINK DOWN on this server.</li>
          </ul>
        </div>
      ) : (
        <Disclosure title="Using a token" className="mt-4">
          <p>
            Anyone on your network can already read these numbers, so OBS needs no password. If you later set DEVICE_TOKEN on the server, this page shows the line to add in OBS. It goes in the
            source&apos;s Custom CSS box, never in the address.
          </p>
        </Disclosure>
      )}
    </Card>
  );
}

export function OverlayStudio() {
  return (
    <AuthGate>
      <Studio />
    </AuthGate>
  );
}
