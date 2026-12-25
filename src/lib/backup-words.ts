import type { BackupChange } from "@/lib/backup";
import { FACE_LIST } from "@/lib/faces";
import { paletteName } from "@/lib/look-plans";
import type { SavedTheme } from "@/lib/types";

/** The dry-run list of a restore, in plain words and grouped by where the setting lives. */

export type ChangeGroup = "Look" | "Screens" | "Alerts" | "Feeds";
export type ChangeLine = {
  key: string;
  group: ChangeGroup;
  kind: BackupChange["kind"];
  /** "Header title", "Claude: warn at". */
  label: string;
  /** The value now and after, when a short text can say it. */
  from?: string;
  to?: string;
  /** A consequence worth reading before agreeing. */
  warning?: string;
};

const LOOK = /^(face|theme|customBg|customGlow|programme|savedThemes\.)/;
const SPLIT = / \/ /;

/** "halo, halo-dusk" as "Halo in Dusk". */
const lookWords = (text: string, saved: readonly SavedTheme[]) => {
  const [face, theme] = text.split(", ");
  return `${FACE_LIST.find((f) => f.key === face)?.name ?? face} in ${paletteName(theme ?? "", saved)}`;
};

function value(change: BackupChange, text: string | undefined, saved: readonly SavedTheme[]): string | undefined {
  if (text === undefined) return undefined;
  const { key } = change;
  if (key === "theme") return paletteName(text, saved);
  if (key === "orientation") return text === "landscape" ? "sideways" : "upright";
  if (key === "pollIntervalMs") return `every ${text.replace(/ s$/, " seconds")}`;
  if (key === "programme") {
    const schedule = /^schedule: (.*)$/.exec(text);
    if (schedule) return schedule[1].split("; ").map((part) => part.replace(/^(\S+) (.*)$/, (_, at: string, look: string) => `${at} ${lookWords(look, saved)}`)).join(", ");
    const rotate = /^every (\d+) min: (.*)$/.exec(text);
    if (rotate) return `every ${rotate[1]} minutes: ${rotate[2].split("; ").map((look) => lookWords(look, saved)).join(", ")}`;
  }
  if (key.endsWith(".limits")) {
    const [hour, day, week] = text.split(SPLIT);
    return `${hour} an hour, ${day} a day, ${week} a week`;
  }
  if (/\.(warnAt|critAt)$/.test(key)) return `${text}%`;
  if (key === "alertPrefs.reminderMin") return text === "0" ? "off" : text;
  if (key.startsWith("savedThemes.")) return text.split(":")[0];
  if (text === "none") return key === "quiet" ? "off" : "not set";
  return text;
}

/** "automatic: Claude, Codex, ..." on both sides, cut down to where the two orders part. */
function orderWords(before: string, after: string): [string, string] {
  const [a, b] = [before, after].map((text) => {
    const [mode, names = ""] = text.split(/: ([^]*)/);
    return { mode: mode === "yours" ? "your own order" : "automatic", names: names.split(", ").filter(Boolean) };
  });
  let first = 0;
  while (first < a.names.length && a.names[first] === b.names[first]) first++;
  if (first === a.names.length && first === b.names.length) return [a.mode, b.mode];
  const words = ({ mode, names }: typeof a) => {
    const rest = names.length - first - 3;
    return `${a.mode === b.mode ? "" : `${mode}, `}${first ? `${names[first - 1]}, then ` : ""}${names.slice(first, first + 3).join(", ")}${rest > 0 ? ` and ${rest} more` : ""}`;
  };
  return [words(a), words(b)];
}

export function describeChange(change: BackupChange, saved: readonly SavedTheme[] = []): ChangeLine {
  const { key, kind } = change;
  const feed = key.startsWith("feeds.") || key === "order";
  const group: ChangeGroup = feed ? "Feeds" : LOOK.test(key) ? "Look" : key.startsWith("alertPrefs.") ? "Alerts" : "Screens";
  const label = key === "programme" ? "Look schedule" : key === "orientation" ? "Small display" : change.label;
  // Added and removed items carry only an internal id, which says nothing to a reader.
  if (kind !== "changed") {
    return { key, group, kind, label, warning: kind === "removed" && feed ? "Its recorded usage is deleted too." : undefined };
  }
  const [from, to] = key === "order" ? orderWords(change.from ?? "", change.to ?? "") : [value(change, change.from, saved), value(change, change.to, saved)];
  // The same words on both sides (new colours under an old name): say only that it changes.
  return from === to ? { key, group, kind, label } : { key, group, kind, label, from, to };
}

export const GROUPS: readonly ChangeGroup[] = ["Look", "Screens", "Alerts", "Feeds"];

/** The body limit in src/proxy.ts. A real backup is a few kilobytes. */
export const BACKUP_MAX_BYTES = 256 * 1024;

/** Reads a picked file. `error` says what is wrong with it and what to pick instead. */
export function readBackupFile(name: string, size: number, text: string): { file: unknown } | { error: string } {
  const shown = name.length > 40 ? `${name.slice(0, 37)}...` : name;
  const pick = "Pick the .json file that “Download backup” saved.";
  if (size === 0 || !text.trim()) return { error: `“${shown}” is empty. ${pick}` };
  if (size > BACKUP_MAX_BYTES) return { error: `“${shown}” is too large to be a settings backup. ${pick}` };
  let file: unknown;
  try {
    file = JSON.parse(text.replace(/^﻿/, ""));
  } catch {
    const cut = text.trimStart().startsWith("{");
    return { error: cut ? `“${shown}” is damaged or was cut short. Download it again, or use another copy.` : `“${shown}” is not a settings backup. ${pick}` };
  }
  const kind = (file as { kind?: unknown } | null)?.kind;
  if (kind !== "ai-usage-monitor-settings") return { error: `“${shown}” is not a settings backup from this monitor. ${pick}` };
  return { file };
}
