"use client";

import { useState } from "react";
import { Button, CopyButton, Dialog, EmptyState, Icon, Input, Segmented } from "@/components/ui";
import { FACE_LIST, findFace } from "@/lib/faces";
import { COLORWAYS, faceColorways, SAVED_THEME_PREFIX, THEME_PRESETS } from "@/lib/theme";
import { isLight, themeToCode } from "@/lib/theme-tools";
import type { Programme } from "@/lib/types";
import { cn } from "@/lib/utils";
import { PaletteSwatch } from "./palette-swatch";
import { radioGridKeys, tabStop } from "./radio-grid";
import { EDITING, isAdapted, rolesOf, type LookApi } from "./use-look";

type Entry = { key: string; name: string; from: string };
type Group = { title: string; entries: Entry[] };
type Tone = "all" | "dark" | "light";

const CLASSIC: Entry[] = THEME_PRESETS.map((p) => ({ key: p.key, name: p.name, from: "Classic" }));
const entriesOf = (face: string): Entry[] => faceColorways(face).map((c) => ({ key: c.key, name: c.name, from: findFace(face).name }));

/** The schedule or rotation has an entry with this palette. */
export function usesTheme(programme: Programme | undefined, key: string): boolean {
  if (programme?.mode === "schedule") return programme.slots.some((s) => s.theme === key);
  if (programme?.mode === "rotate") return programme.items.some((s) => s.theme === key);
  return false;
}

/** Every palette there is, for whichever face is being previewed. */
export function PaletteBrowser({ look, programme, held, onEdit }: { look: LookApi; programme?: Programme; held: boolean; onEdit: () => void }) {
  const [query, setQuery] = useState("");
  const [tone, setTone] = useState<Tone>("all");
  const [showAll, setShowAll] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  const { face, theme } = look.look;

  const mine: Entry[] = [
    ...(look.session?.dirty ? [{ key: EDITING, name: look.session.name || "Unnamed", from: "Not saved yet" }] : []),
    ...look.saved.map((t) => ({ key: SAVED_THEME_PREFIX + t.id, name: t.name, from: "Yours" })),
    ...(look.stored.theme === "custom" || theme === "custom" ? [{ key: "custom", name: "Custom", from: "Two colours" }] : []),
  ];
  const others = FACE_LIST.filter((f) => f.key !== face && f.key !== "classic");
  const own: Group[] = face === "classic" ? [] : [{ title: `Made for ${findFace(face).name}`, entries: entriesOf(face) }];
  const all: Group[] = [
    ...own,
    { title: "Your palettes", entries: mine },
    { title: "Classic palettes", entries: CLASSIC },
    { title: "From the other faces", entries: others.flatMap((f) => entriesOf(f.key)) },
  ];

  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matches = (e: Entry) => {
    const text = `${e.name} ${e.from}`.toLowerCase();
    return words.every((w) => text.includes(w)) && (tone === "all" || isLight(look.specFor(e.key, face).bg) === (tone === "light"));
  };
  const filtering = words.length > 0 || tone !== "all";
  const groups = all
    // The long tail stays folded until asked for, unless the palette in use is in it.
    .filter((g, i) => filtering || showAll || i < all.length - 1 || g.entries.some((e) => e.key === theme))
    .map((g) => ({ ...g, entries: g.entries.filter(matches) }))
    .filter((g) => g.entries.length > 0);
  const folded = !filtering && groups.at(-1)?.title !== all.at(-1)?.title;
  const stop = tabStop(groups.flatMap((g) => g.entries.map((e) => e.key)), theme);

  const saved = look.saved.find((t) => theme === SAVED_THEME_PREFIX + t.id);
  const removed = look.saved.find((t) => t.id === removing);
  const removedKey = SAVED_THEME_PREFIX + removing;

  return (
    <div className="@container flex flex-col gap-5">
      <div className="flex flex-wrap items-end gap-3">
        <Input icon="search" label="Search palettes" hideLabel type="search" placeholder="Search by name or face" value={query} onValueChange={setQuery} fieldClassName="min-w-0 flex-1 basis-56" />
        <Segmented
          label="Brightness"
          hideLabel
          value={tone}
          onValueChange={setTone}
          options={[
            { value: "all", label: "All" },
            { value: "dark", label: "Dark", icon: "moon" },
            { value: "light", label: "Light", icon: "sun" },
          ]}
        />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <span className="mr-1 text-sm text-dim">
          <span className="font-semibold text-text">{look.themeName(theme)}</span> selected
        </span>
        <Button size="sm" icon="edit" onClick={onEdit}>
          {saved || look.editing ? "Edit" : "Make it yours"}
        </Button>
        <CopyButton size="sm" label="Copy share code" value={themeToCode(rolesOf(look.specFor(theme, face)), look.themeName(theme))} />
        {saved && (
          <Button size="sm" variant="quiet" icon="trash" onClick={() => setRemoving(saved.id)}>
            Delete
          </Button>
        )}
      </div>

      <div role="radiogroup" aria-label="Palette" onKeyDown={(e) => radioGridKeys(e, () => look.pending && void look.apply())} className="flex flex-col gap-6">
        {groups.map((group) => (
          <div key={group.title} className="flex flex-col gap-2.5">
            <h3 className="flex items-baseline gap-2 text-sm font-semibold text-text">
              {group.title} <span className="t-num text-xs font-normal text-dim">{group.entries.length}</span>
            </h3>
            <div className="grid grid-cols-2 gap-3 @xl:grid-cols-3 @3xl:grid-cols-4 @5xl:grid-cols-5">
              {group.entries.map((e) => {
                const checked = e.key === theme;
                const adapted = isAdapted(e.key, face);
                return (
                  <button
                    key={e.key}
                    type="button"
                    role="radio"
                    aria-checked={checked}
                    tabIndex={e.key === stop ? 0 : -1}
                    onClick={() => look.choose({ face, theme: e.key })}
                    onDoubleClick={() => look.pending && void look.apply()}
                    className={cn(
                      "min-w-0 cursor-pointer scroll-mt-(--stage-h,1rem) scroll-mb-28 overflow-hidden rounded-md border bg-panel text-left",
                      checked ? "border-primary ring-1 ring-primary" : "border-line hover:border-edge",
                    )}
                  >
                    <PaletteSwatch spec={look.specFor(e.key, face)} />
                    <span className="block border-t border-line px-2.5 py-2">
                      <span className="flex items-center gap-1.5 text-sm font-medium text-text">
                        {checked && <Icon name="check" size={16} strokeWidth={2.5} className="text-glow" />}
                        <span className="truncate">{e.name}</span>
                      </span>
                      <span className="block truncate text-xs text-dim">
                        {e.from}
                        {adapted && ", adapted"}
                        {e.key === look.stored.theme && ", in use"}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>
      {groups.length === 0 && (
        <EmptyState icon="search" title="No palette matches" action={<Button onClick={() => { setQuery(""); setTone("all"); }}>Clear the search</Button>}>
          Try a face, such as Halo, or a colour word, such as ivory.
        </EmptyState>
      )}
      {folded && (
        <Button variant="secondary" iconEnd="chevron-down" className="self-center" onClick={() => setShowAll(true)}>
          Show {COLORWAYS.length - faceColorways(face).length} more from the other faces
        </Button>
      )}
      {!isAdapted(theme, face) && groups.some((g) => g.entries.some((e) => isAdapted(e.key, face))) && (
        <p className="max-w-prose text-[0.8125rem] text-dim">
          Adapted: drawn as dark ink on a pale card for another face. {findFace(face).name} writes straight on the background, so it gets a dark version made from the same colours, as shown.
        </p>
      )}

      <Dialog
        open={removed !== undefined}
        onClose={() => setRemoving(null)}
        title={`Delete ${removed?.name ?? "palette"}?`}
        description="This cannot be undone. Copy its share code first if you might want it back."
        footer={
          <>
            <Button data-autofocus onClick={() => setRemoving(null)}>
              Keep it
            </Button>
            <Button
              variant="danger"
              busy={look.busy}
              onClick={async () => {
                if (removing && (await look.removePalette(removing))) setRemoving(null);
              }}
            >
              Delete
            </Button>
          </>
        }
      >
        {look.stored.theme === removedKey && <p>{held ? "Your saved look uses it, and goes" : "Your screens use it now, and go"} back to the Phosphor palette.</p>}
        {usesTheme(programme, removedKey) && <p className="mt-2">Your {programme?.mode === "rotate" ? "rotation" : "look schedule"} uses it. Those entries change to Phosphor.</p>}
      </Dialog>
    </div>
  );
}
