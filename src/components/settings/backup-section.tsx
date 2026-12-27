"use client";

import { useRef, useState, type DragEvent } from "react";
import { Badge, Button, Card, CardHeader, Dialog, Icon, useToast } from "@/components/ui";
import type { BackupChange } from "@/lib/backup";
import { describeChange, GROUPS, readBackupFile, type ChangeLine } from "@/lib/backup-words";
import { cn } from "@/lib/utils";
import { useConfig } from "./use-config";

const ENDPOINT = "/api/config/backup";
const many = (n: number) => `${n} ${n === 1 ? "change" : "changes"}`;

class Refused extends Error {}
/** Sends a backup. Throws with a message to show. */
async function send(file: unknown, dryRun: boolean): Promise<BackupChange[]> {
  const res = await fetch(dryRun ? `${ENDPOINT}?dryRun=1` : ENDPOINT, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(file) });
  const body = (await res.json().catch(() => null)) as { changes?: BackupChange[]; error?: string } | null;
  if (!res.ok || !body?.changes) throw new Refused(body?.error || `The server answered with an error (${res.status}).`);
  return body.changes;
}
const reason = (error: unknown) => (error instanceof Refused ? error.message : "The server did not answer. Check that it is running, then try again.");

function DownloadCard() {
  const { flushQueuedSave } = useConfig();
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);

  const download = async () => {
    setBusy(true);
    try {
      // A title typed a moment ago belongs in the file.
      await flushQueuedSave();
      const res = await fetch(ENDPOINT, { cache: "no-store" });
      if (!res.ok) throw new Refused(((await res.json().catch(() => null)) as { error?: string } | null)?.error || `The server answered with an error (${res.status}).`);
      const name = /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "")?.[1] ?? "usage-monitor-settings.json";
      const href = URL.createObjectURL(await res.blob());
      const link = document.createElement("a");
      link.href = href;
      link.download = name;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(href), 10_000);
      toast({ title: "Backup downloaded", detail: name, tone: "ok" });
    } catch (error) {
      toast({ title: "Could not make the backup", detail: reason(error), tone: "crit" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardHeader title="Download a backup" description="One small file with how everything is set up, to keep or to move to another computer." />
      <div className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
        <div>
          <h3 className="flex items-center gap-2 text-sm font-semibold text-text">
            <Icon name="check" size={18} className="text-ok" /> In the file
          </h3>
          <p className="mt-1 text-sm text-dim">Faces, palettes, the look schedule, screens, quiet hours, which alerts to send, and your feeds with their monthly prices, limits, marks and order.</p>
        </div>
        <div>
          <h3 className="flex items-center gap-2 text-sm font-semibold text-text">
            <Icon name="lock" size={18} className="text-warn" /> Not in the file
          </h3>
          <p className="mt-1 text-sm text-dim">Provider keys, alert addresses, your password, and your usage. On a new computer you enter the keys again.</p>
        </div>
      </div>
      <Button variant="primary" icon="download" className="mt-5" busy={busy} onClick={() => void download()}>
        {busy ? "Preparing" : "Download backup"}
      </Button>
    </Card>
  );
}

function ChangeList({ lines }: { lines: readonly ChangeLine[] }) {
  return (
    <div className="flex flex-col gap-5">
      {GROUPS.map((group) => {
        const rows = lines.filter((line) => line.group === group);
        if (rows.length === 0) return null;
        return (
          <section key={group} aria-label={group}>
            <h3 className="mb-1.5 text-sm font-semibold text-text">{group}</h3>
            <ul className="divide-y divide-line border-y border-line">
              {rows.map((line) => (
                <li key={line.key} className="py-2.5">
                  <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
                    <span className="min-w-0 font-medium break-words text-text">{line.label}</span>
                    {line.kind !== "changed" && (
                      <Badge tone={line.kind === "added" ? "ok" : "crit"} icon={line.kind === "added" ? "plus" : "minus"}>
                        {line.kind === "added" ? "Added" : "Removed"}
                      </Badge>
                    )}
                    {line.kind === "changed" && line.to === undefined && <span className="text-dim">Replaced</span>}
                  </div>
                  {line.to !== undefined && (
                    <p className="mt-0.5 flex flex-wrap items-baseline gap-x-2 break-words text-dim">
                      <span className="min-w-0">{line.from}</span>
                      <Icon name="chevron-right" size={14} title="becomes" className="self-center" />
                      <span className="min-w-0 font-medium text-text">{line.to}</span>
                    </p>
                  )}
                  {line.warning && <p className="mt-0.5 text-[0.8125rem] text-crit">{line.warning}</p>}
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

type Review = { name: string; file: unknown; lines: ChangeLine[] };
type Done = { name: string; count: number; before: unknown; undone: boolean };

function RestoreCard() {
  const { config, flushQueuedSave, reload } = useConfig();
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [review, setReview] = useState<Review | null>(null);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [same, setSame] = useState<string | null>(null);
  const [done, setDone] = useState<Done | null>(null);
  const input = useRef<HTMLInputElement>(null);

  const check = async (picked: File) => {
    setProblem(null);
    setSame(null);
    setDone(null);
    setBusy(true);
    try {
      const read = readBackupFile(picked.name, picked.size, picked.size > 1_000_000 ? "too large" : await picked.text());
      if ("error" in read) {
        setProblem(read.error);
        return;
      }
      await flushQueuedSave();
      const saved = (read.file as { settings?: { savedThemes?: unknown } }).settings?.savedThemes;
      const changes = await send(read.file, true);
      // Both sides may name palettes the other does not have.
      const themes = [...(Array.isArray(saved) ? saved : []), ...(config?.savedThemes ?? [])];
      if (changes.length === 0) setSame(picked.name);
      else setReview({ name: picked.name, file: read.file, lines: changes.map((change) => describeChange(change, themes)) });
    } catch (error) {
      setProblem(error instanceof Refused ? `“${picked.name}” cannot be restored. ${error.message} Nothing was changed.` : reason(error));
    } finally {
      setBusy(false);
      // So that picking the same file again counts as a change.
      if (input.current) input.current.value = "";
    }
  };

  const restore = async () => {
    if (!review) return;
    setBusy(true);
    setDialogError(null);
    try {
      const current = await fetch(ENDPOINT, { cache: "no-store" });
      const before = current.ok ? ((await current.json()) as unknown) : null;
      const changes = await send(review.file, false);
      await reload();
      setDone({ name: review.name, count: changes.length, before, undone: false });
      setReview(null);
    } catch (error) {
      setDialogError(error instanceof Refused ? `${error.message} Nothing was changed.` : reason(error));
    } finally {
      setBusy(false);
    }
  };

  const undo = async () => {
    if (!done?.before) return;
    setBusy(true);
    setProblem(null);
    try {
      await send(done.before, false);
      await reload();
      setDone({ ...done, undone: true });
    } catch (error) {
      setProblem(`The restore could not be undone. ${reason(error)}`);
    } finally {
      setBusy(false);
    }
  };

  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    setOver(false);
    const files = [...event.dataTransfer.files];
    if (files.length === 1) void check(files[0]);
    else setProblem(files.length ? "Drop one file at a time." : "That was not a file. Drop the .json file itself.");
  };
  const removed = review?.lines.some((line) => line.kind === "removed" && line.warning) ?? false;

  return (
    <Card>
      <CardHeader title="Restore a backup" description="You see every change before anything happens. Your keys and password stay as they are." />
      <label
        onDragOver={(event) => {
          event.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={onDrop}
        className={cn(
          "flex cursor-pointer flex-col items-center gap-1 rounded-md border-2 border-dashed px-4 py-8 text-center transition-colors has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-focus",
          over ? "border-primary bg-soft-ok" : "border-edge bg-well hover:bg-raised",
        )}
      >
        <Icon name="upload" size={24} className="text-dim" />
        <span className="mt-1 text-sm font-semibold text-text">{busy && !review ? "Checking the file" : over ? "Let go to check this file" : "Choose a backup file"}</span>
        <span className="text-[0.8125rem] text-dim">or drop it here</span>
        <input
          ref={input}
          type="file"
          accept=".json,application/json"
          disabled={busy}
          className="sr-only"
          onChange={(event) => {
            const picked = event.target.files?.[0];
            if (picked) void check(picked);
          }}
        />
      </label>

      <div aria-live="polite" className="empty:hidden">
        {problem && (
          <p role="alert" className="mt-4 flex gap-2 text-sm text-crit">
            <Icon name="crit" size={18} className="mt-px" />
            <span className="min-w-0 break-words">{problem}</span>
          </p>
        )}
        {same && (
          <p className="mt-4 flex gap-2 text-sm text-text">
            <Icon name="ok" size={18} className="mt-px text-ok" />
            <span className="min-w-0 break-words">“{same}” matches your settings already. There is nothing to restore.</span>
          </p>
        )}
        {done && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-md border border-line bg-well p-3">
            <p className="flex min-w-0 flex-1 basis-60 gap-2 text-sm text-text">
              <Icon name="ok" size={18} className="mt-px text-ok" />
              <span className="min-w-0 break-words">
                {done.undone ? "Undone. Your earlier settings are back." : `Restored “${done.name}”, with ${many(done.count)}. The screens follow within ten seconds.`}
              </span>
            </p>
            {done.before !== null && !done.undone && (
              <Button size="sm" busy={busy} onClick={() => void undo()}>
                {busy ? "Undoing" : "Undo"}
              </Button>
            )}
          </div>
        )}
      </div>

      <Dialog
        open={review !== null}
        onClose={() => setReview(null)}
        dismissible={!busy}
        size="md"
        title={`Restore ${many(review?.lines.length ?? 0)}?`}
        description={`From “${review?.name ?? ""}”. ${removed ? "You can undo it right after, but not the usage of removed feeds." : "You can undo it right after."}`}
        footer={
          <>
            <Button onClick={() => setReview(null)} disabled={busy}>
              Keep my settings
            </Button>
            <Button variant={removed ? "danger" : "primary"} busy={busy} onClick={() => void restore()}>
              {busy ? "Restoring" : "Restore"}
            </Button>
          </>
        }
      >
        {dialogError && (
          <p role="alert" className="mb-4 text-crit">
            {dialogError}
          </p>
        )}
        {review && <ChangeList lines={review.lines} />}
      </Dialog>
    </Card>
  );
}

/** Settings as a file: save one, or put one back. */
export function BackupSection() {
  return (
    <div className="flex flex-col gap-4">
      <DownloadCard />
      <RestoreCard />
    </div>
  );
}
