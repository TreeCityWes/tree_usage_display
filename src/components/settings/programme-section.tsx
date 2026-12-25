"use client";

import { useEffect, useRef, useState } from "react";
import { Badge, Button, Card, CardHeader, IconButton, Input, Select, useToast } from "@/components/ui";
import { fromHhMm, minutesOfDay, programmePosition, spanWords, timeLabel, type Position } from "@/lib/day-clock";
import { FACE_LIST, findFace } from "@/lib/faces";
import { convertProgramme, freeStart, paletteName, rotationPlans, schedulePlans, type Plan, type Slot } from "@/lib/look-plans";
import { parseProgramme, PROGRAMME_MAX, ROTATE_MIN_MAX } from "@/lib/programme";
import { DEFAULT_THEME_KEY, faceColorways, THEME_PRESETS } from "@/lib/theme";
import type { Look, Programme, SavedTheme } from "@/lib/types";
import { cn } from "@/lib/utils";
import { ChoiceCards } from "./controls";
import { DayBar } from "./day-bar";
import { LookLive, useLiveLooks } from "./look-live";
import { LookThumb } from "./look-thumb";
import { useConfig } from "./use-config";
import { useSaved } from "./use-saved";
import { useServer, useServerNow } from "./use-server";
import { ZoneNote } from "./zone-note";

type Mode = Programme["mode"];
type Running = Exclude<Programme, { mode: "off" }>;

/** The server keeps only the plan in use, so this browser remembers the others. */
const MEMORY_KEY = "look-plans";
function remember(programme: Programme) {
  if (programme.mode === "off") return;
  try {
    const kept = JSON.parse(localStorage.getItem(MEMORY_KEY) ?? "{}") as Record<string, unknown>;
    localStorage.setItem(MEMORY_KEY, JSON.stringify({ ...kept, [programme.mode]: programme }));
  } catch {
    // Private mode: switching back starts from a ready-made plan.
  }
}
function remembered(mode: "schedule" | "rotate", saved: SavedTheme[] | undefined): Programme | null {
  try {
    const kept = (JSON.parse(localStorage.getItem(MEMORY_KEY) ?? "{}") as Record<string, unknown>)[mode];
    // A palette it used may be gone since.
    return kept ? parseProgramme(kept, saved) : null;
  } catch {
    return null;
  }
}

const looks = (programme: Programme): readonly Look[] => (programme.mode === "schedule" ? programme.slots : programme.mode === "rotate" ? programme.items : []);

/** What the screens show this minute, and what follows. */
function NowAndNext({ programme, position, now }: { programme: Programme; position: Position | null; now: number | null }) {
  const { config, demo, faceKey, themeKey } = useConfig();
  const { info } = useServer();
  const { setRoot, ...live } = useLiveLooks();
  const h12 = config?.clock?.h12 === true;
  const list = looks(programme);
  const running = programme.mode !== "off" && !demo;
  const current: Look = running ? (info?.look ?? config?.look ?? list[position?.index ?? 0]) : { face: faceKey, theme: themeKey };
  const next = running && position?.next != null ? list[position.next] : null;
  const name = (look: Look) => (
    <>
      <span className="block truncate font-heading text-lg leading-tight font-semibold text-text">{findFace(look.face).name}</span>
      <span className="block truncate text-sm text-dim">{paletteName(look.theme, config?.savedThemes)}</span>
    </>
  );
  return (
    <div ref={setRoot} className={next ? "grid grid-cols-2 gap-4" : "flex flex-col gap-x-10 gap-y-4 sm:flex-row sm:items-center"}>
      <div className={cn("flex min-w-0 gap-3", next ? "flex-col xl:flex-row xl:items-center" : "shrink-0 items-center")}>
        <LookLive look={current} live={live} />
        <div className="min-w-0">
          <p className="text-[0.8125rem] text-dim">On the screens now</p>
          {name(current)}
        </div>
      </div>
      <div className={cn("flex min-w-0 gap-3", next ? "flex-col xl:flex-row xl:items-center" : "items-center")}>
        {next && position && now !== null ? (
          <>
            <LookLive look={next} live={live} />
            <div className="min-w-0">
              <p className="text-[0.8125rem] text-dim">
                Next at <span className="t-num text-sm text-text">{timeLabel(now + position.minutes, h12)}</span>
                <span className="max-sm:hidden">, in {spanWords(position.minutes)}</span>
              </p>
              {name(next)}
            </div>
          </>
        ) : (
          <p className="text-sm text-dim">
            {demo ? "Demo mode is on, so the schedule waits until you switch it off." : programme.mode === "off" ? "Nothing is planned. The screens keep the look you picked under Appearance." : "There is only one look, so nothing changes. Add another."}
          </p>
        )}
      </div>
    </div>
  );
}

function LookFields({ look, name, onChange }: { look: Look; name: string; onChange: (look: Look) => void }) {
  const { config } = useConfig();
  const own = faceColorways(look.face);
  const face = findFace(look.face);
  const strays = [...own, ...THEME_PRESETS].some((t) => t.key === look.theme) || look.theme === "custom" || look.theme.startsWith("saved:") ? [] : [look.theme];
  const groups = [
    ...(own.length ? [{ label: `Made for ${face.name}`, options: own.map((c) => ({ value: c.key, label: c.name })) }] : []),
    { label: "Classic palettes", options: THEME_PRESETS.map((t) => ({ value: t.key, label: t.name })) },
    { label: "Yours", options: [...(config?.savedThemes ?? []).map((t) => ({ value: `saved:${t.id}`, label: t.name })), { value: "custom", label: "Custom colours" }] },
    ...(strays.length ? [{ label: "From another face", options: strays.map((key) => ({ value: key, label: paletteName(key, config?.savedThemes) })) }] : []),
  ];
  return (
    <>
      <Select
        label="Face"
        aria-label={`Face, ${name}`}
        options={[
          { label: "Both screens", options: FACE_LIST.filter((f) => f.cyd).map((f) => ({ value: f.key, label: f.name })) },
          { label: "Phone only (small display shows Classic)", options: FACE_LIST.filter((f) => !f.cyd).map((f) => ({ value: f.key, label: f.name })) },
        ]}
        value={look.face}
        onValueChange={(key) => {
          // A palette made for the old face gives way to the new face's first one.
          const suits = !faceColorways(look.face).some((c) => c.key === look.theme);
          onChange({ face: key, theme: suits ? look.theme : (faceColorways(key)[0]?.key ?? DEFAULT_THEME_KEY) });
        }}
      />
      <Select label="Palette" aria-label={`Palette, ${name}`} options={groups} value={look.theme} onValueChange={(theme) => onChange({ ...look, theme })} />
    </>
  );
}

const ROW = "flex flex-wrap items-end gap-x-3 gap-y-3 rounded-md border bg-well p-3";

function SlotRow({ slot, index, now, taken, only, onChange, onRemove }: { slot: Slot; index: number; now: boolean; taken: (start: string) => boolean; only: boolean; onChange: (slot: Slot) => void; onRemove: () => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const clash = draft !== null && draft !== slot.start && taken(draft);
  const commit = () => {
    if (draft && !clash && draft !== slot.start) onChange({ ...slot, start: draft });
    if (!clash) setDraft(null);
  };
  return (
    <li className={`${ROW} ${now ? "border-primary" : "border-line"}`}>
      <LookThumb look={slot} className="mb-px" />
      <Input
        label="From"
        aria-label={`Start time of look ${index + 1}`}
        type="time"
        fieldClassName="w-32 max-sm:flex-1"
        value={draft ?? slot.start}
        onValueChange={(value) => value && setDraft(value)}
        onBlur={commit}
        onKeyDown={(event) => event.key === "Enter" && commit()}
        aria-invalid={clash || undefined}
      />
      <IconButton icon="trash" label={only ? "Keep at least one look, or switch the schedule off" : `Remove the look from ${slot.start}`} disabled={only} onClick={onRemove} className="sm:order-last sm:ml-auto" />
      <div className="grid min-w-0 flex-1 basis-64 grid-cols-2 gap-3">
        <LookFields look={slot} name={`from ${slot.start}`} onChange={(look) => onChange({ ...slot, ...look })} />
      </div>
      {clash && (
        <p role="alert" className="w-full text-[0.8125rem] text-crit">
          Another look already starts at {draft}. Pick a different time.
        </p>
      )}
      {now && <NowBadge />}
    </li>
  );
}
const NowBadge = () => (
  <Badge tone="ok" icon="check" className="sm:mb-2">
    Showing now
  </Badge>
);

function ItemRow({ item, index, count, now, onChange, onMove, onRemove }: { item: Look; index: number; count: number; now: boolean; onChange: (look: Look) => void; onMove: (by: 1 | -1) => void; onRemove: () => void }) {
  return (
    <li className={`${ROW} ${now ? "border-primary" : "border-line"}`}>
      <span className="t-num w-5 self-center text-center text-lg text-dim">{index + 1}</span>
      <LookThumb look={item} className="mb-px" />
      <div className="ml-auto flex sm:order-last">
        <IconButton icon="chevron-up" label={`Move look ${index + 1} earlier`} disabled={index === 0} onClick={() => onMove(-1)} />
        <IconButton icon="chevron-down" label={`Move look ${index + 1} later`} disabled={index === count - 1} onClick={() => onMove(1)} />
        <IconButton icon="trash" label={count === 1 ? "Keep at least one look, or switch the schedule off" : `Remove look ${index + 1}`} disabled={count === 1} onClick={onRemove} />
      </div>
      <div className="grid min-w-0 flex-1 basis-64 grid-cols-2 gap-3">
        <LookFields look={item} name={`look ${index + 1}`} onChange={onChange} />
      </div>
      {now && <NowBadge />}
    </li>
  );
}

function EveryField({ minutes, count, onSave }: { minutes: number; count: number; onSave: (minutes: number) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const value = draft === null ? minutes : Number(draft);
  const ok = Number.isInteger(value) && value >= 1 && value <= ROTATE_MIN_MAX;
  const commit = () => {
    if (ok && value !== minutes) onSave(value);
    if (ok) setDraft(null);
  };
  return (
    <Input
      label="Show each look for"
      type="number"
      inputMode="numeric"
      min={1}
      max={ROTATE_MIN_MAX}
      suffix="min"
      mono
      fieldClassName="max-w-72"
      value={draft ?? String(minutes)}
      error={ok ? undefined : `Type whole minutes, from 1 to ${ROTATE_MIN_MAX} (a day).`}
      hint={count > 1 && ok ? `All ${count} looks take ${spanWords(value * count)}, then it starts over.` : undefined}
      onValueChange={setDraft}
      onBlur={commit}
      onKeyDown={(event) => event.key === "Enter" && commit()}
    />
  );
}

function Plans({ plans, onPick }: { plans: readonly Plan[]; onPick: (programme: Programme) => void }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {plans.map((plan) => (
        <button
          key={plan.key}
          type="button"
          onClick={() => onPick(plan.programme)}
          className="flex min-w-0 cursor-pointer flex-col gap-2 rounded-md border border-edge bg-well p-3 text-left hover:bg-raised"
        >
          <span aria-hidden="true" className="flex h-7 w-full overflow-hidden rounded-sm border border-edge">
            {looks(plan.programme).map((look, i) => (
              <span key={i} className="relative flex-1">
                <LookThumb look={look} fill className="py-1 [&>span]:h-[3px]" />
              </span>
            ))}
          </span>
          <span>
            <span className="block text-sm font-semibold text-text">{plan.name}</span>
            <span className="mt-0.5 block text-[0.8125rem] leading-snug text-dim">{plan.note}</span>
          </span>
        </button>
      ))}
    </div>
  );
}

/** Changes the face and palette by the clock: off, by time of day, or in turns. */
export function ProgrammeSection() {
  const { config, customBg, customGlow, faceKey, saveConfig, themeKey } = useConfig();
  const { toast } = useToast();
  const { info, refresh } = useServer();
  const now = useServerNow();
  const [programme, store] = useSaved<Programme>(config?.programme ?? { mode: "off" }, async (next) => {
    const ok = await saveConfig({ programme: next });
    await refresh();
    return ok;
  });
  const savedThemes = config?.savedThemes;
  const h12 = config?.clock?.h12 === true;
  const save = (next: Programme) => {
    remember(programme);
    remember(next);
    store(next);
  };

  const minutes = now !== null && info ? minutesOfDay(now, info.offsetMin) : null;
  const position = now !== null && info ? programmePosition(programme, now, info.offsetMin) : null;

  /** At each change, ask the server what it shows now rather than assume it. */
  const spot = position?.index;
  const asked = useRef(spot);
  useEffect(() => {
    if (asked.current === spot) return;
    asked.current = spot;
    void refresh();
  }, [spot, refresh]);

  const current: Look = { face: faceKey, theme: themeKey };
  const lookStore = { customBg, customGlow, savedThemes };
  const pickMode = (mode: Mode) => {
    if (mode === programme.mode) return;
    if (mode === "off") return save({ mode });
    const plans = mode === "schedule" ? schedulePlans(current, lookStore) : rotationPlans();
    save(remembered(mode, savedThemes) ?? convertProgramme(programme, mode) ?? plans[0].programme);
  };

  const replaceWith = (plan: Programme) => {
    const before = programme;
    save(plan);
    toast({ title: "Plan replaced", detail: "Your earlier list is one press away.", tone: "ok", action: { label: "Bring it back", onClick: () => save(before) } });
  };

  const list = looks(programme);
  const full = list.length >= PROGRAMME_MAX;
  const add = () => {
    const look = list.at(-1) ?? current;
    if (programme.mode === "schedule") {
      const slots = [...programme.slots, { start: freeStart(programme.slots), face: look.face, theme: look.theme }];
      save({ mode: "schedule", slots: slots.sort((a, b) => (a.start < b.start ? -1 : 1)) });
    } else if (programme.mode === "rotate") {
      save({ ...programme, items: [...programme.items, { ...look }] });
    }
  };

  const editor = (running: Running) =>
    running.mode === "schedule" ? (
      <>
        <DayBar
          now={minutes}
          h12={h12}
          spans={running.slots.map((slot, i) => {
            const next = running.slots[(i + 1) % running.slots.length];
            return {
              key: slot.start,
              start: fromHhMm(slot.start) ?? 0,
              end: fromHhMm(next.start) ?? 0,
              title: `${findFace(slot.face).name} from ${slot.start}`,
              current: i === spot,
              fill: <LookThumb look={slot} fill />,
            };
          })}
        />
        <ol aria-label="Looks by start time" className="mt-5 flex flex-col gap-3">
          {running.slots.map((slot, i) => (
            <SlotRow
              key={slot.start}
              slot={slot}
              index={i}
              now={i === spot}
              only={running.slots.length === 1}
              taken={(start) => running.slots.some((s) => s.start === start)}
              onChange={(next) => save({ mode: "schedule", slots: running.slots.map((s, j) => (j === i ? next : s)).sort((a, b) => (a.start < b.start ? -1 : 1)) })}
              onRemove={() => save({ mode: "schedule", slots: running.slots.filter((_, j) => j !== i) })}
            />
          ))}
        </ol>
      </>
    ) : (
      <>
        <EveryField minutes={running.everyMin} count={running.items.length} onSave={(everyMin) => save({ ...running, everyMin })} />
        <ol aria-label="Looks in order" className="mt-5 flex flex-col gap-3">
          {running.items.map((item, i) => (
            <ItemRow
              key={i}
              item={item}
              index={i}
              count={running.items.length}
              now={i === spot}
              onChange={(look) => save({ ...running, items: running.items.map((x, j) => (j === i ? look : x)) })}
              onMove={(by) => {
                const items = [...running.items];
                [items[i], items[i + by]] = [items[i + by], items[i]];
                save({ ...running, items });
              }}
              onRemove={() => save({ ...running, items: running.items.filter((_, j) => j !== i) })}
            />
          ))}
        </ol>
      </>
    );

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <NowAndNext programme={programme} position={position} now={minutes} />
        <ZoneNote className="mt-4 border-t border-line pt-3" />
      </Card>
      <Card>
        <ChoiceCards
          label="Change the look"
          className="md:grid-cols-3"
          value={programme.mode}
          onValueChange={pickMode}
          options={[
            { value: "off", title: "Never", note: "Always the look picked under Appearance." },
            { value: "schedule", title: "By time of day", note: "Each look starts at a set time, every day." },
            { value: "rotate", title: "In turns", note: "Looks follow one another, all day long." },
          ]}
        />
      </Card>
      {programme.mode !== "off" && (
        <>
          <Card data-search-skip="">
            <CardHeader
              title={programme.mode === "schedule" ? "Your day" : "Your looks"}
              description={programme.mode === "schedule" ? "Each look stays until the next one starts, the last one through the night." : undefined}
              actions={<Badge>{`${list.length} of ${PROGRAMME_MAX}`}</Badge>}
            />
            {editor(programme)}
            <Button icon="plus" className="mt-4" disabled={full} onClick={add}>
              {full ? `${PROGRAMME_MAX} looks is the most` : "Add a look"}
            </Button>
          </Card>
          <Card>
            <CardHeader title="Start from a ready-made plan" description="Replaces the list above." />
            <Plans plans={programme.mode === "schedule" ? schedulePlans(current, lookStore) : rotationPlans()} onPick={replaceWith} />
          </Card>
        </>
      )}
    </div>
  );
}
