"use client";

import { useMemo, useRef, useState } from "react";
import { Button, Card, ColorInput, CopyButton, Dialog, Field, Icon, Input, Select, Segmented, Switch } from "@/components/ui";
import { FACE_LIST } from "@/lib/faces";
import { SAVED_THEME_NAME_MAX, SAVED_THEMES_MAX } from "@/lib/saved-themes";
import { faceColorways, SAVED_THEME_PREFIX, THEME_PRESETS, type ThemeRole } from "@/lib/theme";
import {
  checkTheme,
  codeToTheme,
  deriveTheme,
  fixRole,
  fixTheme,
  normalizeSeed,
  picksFromPixels,
  randomSeed,
  SEED_MAX,
  surpriseTheme,
  themeToCode,
  type Picks,
  type ThemeIssue,
} from "@/lib/theme-tools";
import type { LookApi } from "./use-look";

const ROLE: Record<ThemeRole, { name: string; use: string }> = {
  bg: { name: "Background", use: "Behind everything" },
  panel: { name: "Panel", use: "Cards and tiles" },
  text: { name: "Text", use: "Names and numbers" },
  dim: { name: "Quiet text", use: "Labels and reset times" },
  line: { name: "Lines", use: "Borders and unlit marks" },
  accent: { name: "Accent", use: "Window names and details" },
  glow: { name: "Main colour", use: "Meters in the normal range" },
  warn: { name: "High", use: "Meters past the warn level" },
  crit: { name: "Critical", use: "Meters past the critical level" },
};
const ORDER: readonly ThemeRole[] = ["bg", "panel", "line", "text", "dim", "accent", "glow", "warn", "crit"];

function issueText(issue: ThemeIssue): string {
  const { name } = ROLE[issue.role];
  if (issue.kind === "alike") return `${name} and ${ROLE[issue.other].name.toLowerCase()} look almost the same.`;
  if (issue.role === "line") return "Lines vanish into the background.";
  return `${name} is hard to see on the ${ROLE[issue.on].name.toLowerCase()} (contrast ${issue.ratio.toFixed(1)}, needs ${issue.min}).`;
}

/** Reads a picture's colours in this browser; nothing is sent anywhere. */
async function picturePicks(file: File): Promise<Picks | null> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 96 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return picksFromPixels(ctx.getImageData(0, 0, canvas.width, canvas.height).data);
}

type Mode = "simple" | "all";

/** Builds a palette: from two or three colours, all nine, a seed, a picture or a share code. `live` says whether the screens may be showing a palette. */
export function ThemeEditor({ look, live }: { look: LookApi; live: (theme: string) => boolean }) {
  const { session, edit } = look;
  const [mode, setMode] = useState<Mode>("simple");
  const [ownAccent, setOwnAccent] = useState(false);
  const [seed, setSeed] = useState("");
  const [picks, setPicks] = useState<Picks | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const roles = session?.roles;
  const issues = useMemo(() => (roles ? checkTheme(roles) : []), [roles]);
  if (!session || !roles) return null;

  const saved = look.saved.find((t) => t.id === session.id);
  const nameError = session.name.trim() ? undefined : "Give the palette a name.";
  const chosen: Picks = { bg: roles.bg, glow: roles.glow, accent: roles.accent };

  const derive = (what: string, next: Picks) => {
    const made = deriveTheme(next);
    const moved = [
      made.bg !== next.bg && "background",
      made.glow !== next.glow && "main colour",
      next.accent && made.accent !== next.accent && "accent",
    ].filter(Boolean);
    setPicks(next);
    setNotice(moved.length ? `Your ${moved.join(" and ")} moved a little so everything can be read.` : null);
    edit(what, { roles: made });
  };
  /** The colour as picked, not as adjusted, or a drag in the picker would fight the user. */
  const raw = picks && deriveTheme(picks).bg === roles.bg && deriveTheme(picks).glow === roles.glow ? picks : chosen;
  const pick = (role: "bg" | "glow" | "accent", hex: string) => {
    const base: Picks = { bg: raw.bg, glow: raw.glow, ...(ownAccent ? { accent: raw.accent ?? roles.accent } : {}) };
    derive(`pick-${role}`, { ...base, [role]: hex });
  };

  const surprise = (next: string) => {
    const clean = normalizeSeed(next);
    if (!clean) return;
    const made = surpriseTheme(clean);
    setSeed(clean);
    setPicks(null);
    setNotice(null);
    // A new idea is a new palette: it must not overwrite a saved one that happens to be open.
    edit("surprise", { ...made, id: null });
  };

  const onPicture = async (chosenFile: File | undefined) => {
    if (!chosenFile) return;
    try {
      const found = await picturePicks(chosenFile);
      if (!found) throw new Error("empty");
      setSeed("");
      setOwnAccent(Boolean(found.accent));
      setPicks(null);
      setNotice("Made from your picture. It was read in this browser and not uploaded.");
      const name = chosenFile.name.replace(/\.[^.]*$/, "").replace(/[_-]+/g, " ").trim().slice(0, SAVED_THEME_NAME_MAX).trim();
      edit("picture", { roles: deriveTheme(found), name: name || "From a picture", id: null });
    } catch {
      setNotice("That file could not be read as a picture. Try a JPEG or PNG.");
    }
  };

  return (
    <div className="@container flex flex-col gap-5">
      <Card pad="sm" className="flex flex-col gap-4 bg-well">
        <Select
          label="Start from"
          value={saved ? SAVED_THEME_PREFIX + saved.id : ""}
          onValueChange={(key) => {
            if (!key) return;
            setSeed("");
            setPicks(null);
            setNotice(null);
            look.startFrom(key);
            look.choose({ face: look.look.face, theme: key });
          }}
          options={[
            { value: "", label: saved ? "Another palette" : "Choose a palette" },
            ...(look.saved.length ? [{ label: "Yours", options: look.saved.map((t) => ({ value: SAVED_THEME_PREFIX + t.id, label: t.name })) }] : []),
            { label: "Classic", options: THEME_PRESETS.map((p) => ({ value: p.key, label: p.name })) },
            ...FACE_LIST.filter((f) => faceColorways(f.key).length > 0).map((f) => ({
              label: f.name,
              options: faceColorways(f.key).map((c) => ({ value: c.key, label: c.name })),
            })),
          ]}
        />
        <div className="flex flex-wrap items-end gap-2">
          <Button icon="bolt" onClick={() => surprise(randomSeed())}>
            Surprise me
          </Button>
          <Button icon="upload" onClick={() => file.current?.click()}>
            From a picture
          </Button>
          <input
            ref={file}
            type="file"
            accept="image/*"
            className="sr-only"
            tabIndex={-1}
            aria-hidden="true"
            onChange={(event) => {
              void onPicture(event.target.files?.[0]);
              event.target.value = "";
            }}
          />
          <Button icon="download" onClick={() => setImporting(true)}>
            Paste a code
          </Button>
          <form
            className="flex items-end gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              surprise(seed);
            }}
          >
            <Field label="Seed" hideLabel>
              {(control) => (
                <input
                  {...control}
                  value={seed}
                  maxLength={SEED_MAX}
                  placeholder="Seed"
                  autoComplete="off"
                  autoCapitalize="characters"
                  spellCheck={false}
                  onChange={(event) => setSeed(event.target.value)}
                  className="t-num h-10 w-28 rounded-sm border border-edge bg-panel px-3 text-base text-text placeholder:text-dim sm:text-sm"
                />
              )}
            </Field>
            {seed && (
              <Button type="submit" variant="quiet">
                Use seed
              </Button>
            )}
          </form>
        </div>
        <p className="text-[0.8125rem] text-dim">
          {seed ? `The seed ${normalizeSeed(seed)} always gives this palette, on any device.` : "A surprise comes with a seed: enter the same seed to get the same palette again."}
        </p>
      </Card>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <Segmented
          label="Colours to set"
          hideLabel
          value={mode}
          onValueChange={setMode}
          options={[
            { value: "simple", label: "A few colours" },
            { value: "all", label: "All nine" },
          ]}
        />
        <Button variant="quiet" size="sm" disabled={session.past.length === 0} onClick={() => { setPicks(null); setNotice(null); look.undo(); }}>
          Undo
        </Button>
      </div>

      {mode === "simple" ? (
        <div className="flex flex-col gap-4">
          <div className="grid gap-4 @lg:grid-cols-2 @3xl:grid-cols-3">
            <ColorInput label="Background" hint="Dark or light, your choice." value={raw.bg} onValueChange={(v) => pick("bg", v)} />
            <ColorInput label="Main colour" hint="Meters and highlights." value={raw.glow} onValueChange={(v) => pick("glow", v)} />
            {ownAccent && <ColorInput label="Accent" hint="Window names and details." value={raw.accent ?? roles.accent} onValueChange={(v) => pick("accent", v)} />}
          </div>
          <Switch
            label="Choose the accent too"
            hint="Off: it follows the main colour."
            checked={ownAccent}
            onCheckedChange={(on) => {
              setOwnAccent(on);
              if (!on) derive("accent-off", { bg: raw.bg, glow: raw.glow });
            }}
            className="max-w-md"
          />
          <p className="max-w-prose text-[0.8125rem] text-dim">Panel, lines, text and the high and critical colours are worked out from these, and always readable. Changing a colour here replaces all nine.</p>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-x-4 gap-y-4 @3xl:grid-cols-3">
          {ORDER.map((role) => {
            const issue = issues.find((i) => i.role === role);
            return (
              <div key={role} className="flex min-w-0 flex-col items-start gap-1.5">
                <ColorInput
                  label={ROLE[role].name}
                  hint={ROLE[role].use}
                  value={roles[role]}
                  fieldClassName="w-full"
                  onValueChange={(hex) => {
                    setNotice(null);
                    edit(`role-${role}`, { roles: { ...roles, [role]: hex } });
                  }}
                />
                {issue && (
                  <p className="flex items-center gap-1.5 text-[0.8125rem] text-text">
                    <Icon name="warn" size={16} className="shrink-0 text-warn" />
                    {issue.kind === "alike" ? `Too close to ${ROLE[issue.other].name.toLowerCase()}` : "Hard to see"}
                    <Button size="sm" aria-label={`Fix ${ROLE[role].name.toLowerCase()}`} onClick={() => edit(`fix-${role}`, { roles: fixRole(roles, role) })}>
                      Fix
                    </Button>
                  </p>
                )}
              </div>
            );
          })}
        </div>
      )}

      <div role="status" className="rounded-md border border-line bg-well p-3 text-sm">
        {notice && <p className="mb-2 text-dim">{notice}</p>}
        {issues.length === 0 ? (
          <p className="flex items-center gap-2 text-text">
            <Icon name="ok" className="text-ok" />
            Everything reads clearly.
          </p>
        ) : (
          <div className="flex flex-wrap items-start justify-between gap-3">
            <ul className="flex min-w-0 flex-1 basis-60 flex-col gap-1">
              {issues.map((issue) => (
                <li key={`${issue.kind}-${issue.role}-${issue.kind === "alike" ? issue.other : ""}`} className="flex gap-2 text-text">
                  <Icon name="warn" size={18} className="mt-px shrink-0 text-warn" />
                  {issueText(issue)}
                </li>
              ))}
            </ul>
            <Button icon="check" onClick={() => edit("fix-all", { roles: fixTheme(roles) })}>
              {issues.length === 1 ? "Fix it" : `Fix all ${issues.length}`}
            </Button>
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-end gap-3 border-t border-line pt-5">
        <Input label="Name" value={session.name} maxLength={SAVED_THEME_NAME_MAX} error={nameError} onValueChange={(name) => edit("name", { name })} fieldClassName="min-w-0 flex-1 basis-52" />
        <div className="flex flex-wrap gap-2">
          <Button icon="check" busy={look.busy} disabled={Boolean(nameError) || (saved ? !session.dirty : look.full)} onClick={() => void look.savePalette()}>
            {saved ? "Save changes" : "Save palette"}
          </Button>
          {saved && (
            <Button busy={look.busy} disabled={Boolean(nameError) || look.full} onClick={() => void look.savePalette(true)}>
              Save as a copy
            </Button>
          )}
          <CopyButton size="md" label="Copy share code" value={themeToCode(roles, session.name)} />
        </div>
      </div>
      <p className="-mt-2 text-[0.8125rem] text-dim">
        {look.full
          ? `You have ${SAVED_THEMES_MAX} palettes, the most there is room for. Delete one to save another.`
          : saved && live(SAVED_THEME_PREFIX + saved.id)
            ? "Your screens use this palette, so saving changes them too."
            : "Saving keeps it under Palettes. Your screens change only when you apply it."}
      </p>

      <ImportDialog open={importing} onClose={() => setImporting(false)} onTheme={(theme) => { setSeed(""); setPicks(null); setNotice(null); edit("import", { ...theme, id: null }); }} />
    </div>
  );
}

function ImportDialog({ open, onClose, onTheme }: { open: boolean; onClose: () => void; onTheme: (theme: { roles: LookRoles; name: string }) => void }) {
  const [code, setCode] = useState("");
  const [error, setError] = useState<string>();
  const close = () => {
    setCode("");
    setError(undefined);
    onClose();
  };
  return (
    <Dialog
      open={open}
      onClose={close}
      title="Paste a share code"
      description="Someone's palette as one line of text. You can look at it before saving."
      footer={
        <>
          <Button onClick={close}>Cancel</Button>
          <Button type="submit" form="palette-import" variant="primary">
            Open palette
          </Button>
        </>
      }
    >
      <form
        id="palette-import"
        onSubmit={(event) => {
          event.preventDefault();
          const theme = codeToTheme(code);
          if ("error" in theme) return setError(theme.error);
          onTheme(theme);
          close();
        }}
      >
        <Input label="Share code" data-autofocus mono autoComplete="off" autoCapitalize="none" spellCheck={false} placeholder="um1." value={code} error={error} onValueChange={(v) => { setCode(v); setError(undefined); }} />
      </form>
    </Dialog>
  );
}
type LookRoles = NonNullable<LookApi["session"]>["roles"];
