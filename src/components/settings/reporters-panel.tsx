"use client";

import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import type { ReportersPayload } from "@/app/api/reporters/route";
import {
  Button,
  Card,
  CardHeader,
  CopyButton,
  Dialog,
  Icon,
  type IconName,
  Input,
  Segmented,
  Skeleton,
  StatusPill,
  type StatusState,
  useToast,
} from "@/components/ui";
import { isLoopback, reporterCommands, type ReporterOs, reporterServer } from "@/lib/reporter-commands";
import type { ReporterView } from "@/lib/reporters";

const POLL_MS = 20_000;
/** While someone is watching for the first report. */
const WATCH_MS = 3_000;

async function api<T>(path: string, method: "GET" | "POST" | "DELETE" = "GET", body?: unknown): Promise<T> {
  const res = await fetch(`/api/reporters${path}`, {
    method,
    cache: "no-store",
    ...(method === "POST" ? { headers: { "content-type": "application/json" }, body: JSON.stringify(body ?? {}) } : {}),
  });
  const data = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!res.ok || !data) throw new Error(data?.error ?? `The server answered ${res.status}.`);
  return data;
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : "Something went wrong.");

function ago(now: number, then: number): string {
  const minutes = Math.max(0, Math.floor((now - then) / 60_000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  return hours < 48 ? `${hours} h ago` : `${Math.floor(hours / 24)} days ago`;
}

/** One place that agy can run: this server, or another computer. */
function Row({ icon, name, state, word, detail, title, next, action }: {
  icon: IconName;
  name: string;
  state: StatusState;
  word: string;
  detail?: string;
  /** What is wrong, then what to do. */
  title?: string;
  next?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <li className="flex items-start gap-3 border-t border-line py-3 first:border-t-0 last:pb-0">
      <Icon name={icon} className="mt-1.5 text-dim" />
      <div className="min-w-0 flex-1">
        <div className="flex min-h-8 flex-wrap items-center gap-x-3 gap-y-1">
          <h3 className="min-w-0 text-base font-semibold break-words text-text">{name}</h3>
          <StatusPill state={state}>{word}</StatusPill>
          {detail && <span className="text-[0.8125rem] text-dim">{detail}</span>}
          {action && <span className="ml-auto">{action}</span>}
        </div>
        {title && <p className="mt-1 max-w-prose text-sm text-text">{title}.</p>}
        {next && <p className="mt-0.5 max-w-prose text-sm text-dim">{next}</p>}
      </div>
    </li>
  );
}

function LocalRow({ local, now, onRetry }: { local: ReportersPayload["local"]; now: number; onRetry: () => void }) {
  const base = { icon: "nodes" as const, name: "This server" };
  if (local.state === "off") {
    return <Row {...base} state="off" word="Off" next="To use agy here, install it, sign in, and turn on the Antigravity feed. A server without agy needs another computer instead." />;
  }
  if (local.state === "waiting") return <Row {...base} state="off" word="Not checked yet" next="agy runs with the next collection, within a few minutes." />;
  if (local.state === "ok") return <Row {...base} state="ok" word="Reading" detail={local.okAt ? `Last read ${ago(now, local.okAt)}` : undefined} />;
  return (
    <Row
      {...base}
      state={local.paused ? "crit" : "warn"}
      word={local.paused ? "Paused" : "No reading"}
      title={local.title}
      next={local.paused ? <>{local.next} Then choose Try again.</> : local.next}
      action={<Button size="sm" icon="refresh" onClick={onRetry}>Try again</Button>}
    />
  );
}

function ReporterRow({ reporter, now, onRevoke }: { reporter: ReporterView; now: number; onRevoke: () => void }) {
  const last = reporter.seenAt === undefined ? undefined : `Last report ${ago(now, reporter.seenAt)}`;
  const look: { state: StatusState; word: string; title?: string; next?: ReactNode } = {
    waiting: { state: "off" as const, word: "Waiting", next: "No report yet. The setup command was shown once; if it is gone, revoke this computer and add it again." },
    ok: { state: "ok" as const, word: "Reporting" },
    late: { state: "stale" as const, word: "Silent", next: "Check that the computer is on and that its reporter is scheduled." },
    problem: {
      state: reporter.paused ? ("crit" as const) : ("warn" as const),
      word: reporter.paused ? "Paused" : "No reading",
      title: reporter.title,
      next: reporter.paused ? (
        <>{reporter.next} Then run the reporter there once with <code className="t-num text-text">--resume</code>, which can cost at most one model turn.</>
      ) : reporter.next,
    },
  }[reporter.state];
  return (
    <Row
      icon="screen"
      name={reporter.name}
      detail={last}
      {...look}
      action={<Button size="sm" variant="quiet" icon="trash" onClick={onRevoke} aria-label={`Revoke ${reporter.name}`}>Revoke</Button>}
    />
  );
}

function Command({ label, value }: { label: string; value: string }) {
  const id = useId();
  return (
    <div className="overflow-hidden rounded-sm border border-edge bg-well">
      <div className="flex items-center justify-between gap-3 border-b border-line py-2 pr-2 pl-3">
        <span id={id} className="text-[0.8125rem] text-dim">{label}</span>
        <CopyButton value={value} label="Copy" />
      </div>
      {/* Focusable, so the keyboard can scroll it and select the text by hand. */}
      <pre tabIndex={0} role="region" aria-labelledby={id} className="max-h-52 overflow-auto p-3 font-mono text-[0.8125rem] leading-relaxed whitespace-pre text-text">{value}</pre>
    </div>
  );
}

function Step({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <li className="grid grid-cols-[1.75rem_1fr] gap-x-3">
      <span aria-hidden="true" className="t-num grid size-7 place-items-center rounded-full border border-edge text-sm text-text">{n}</span>
      <div className="min-w-0">
        <h3 className="pt-0.5 text-base font-semibold text-text">{title}</h3>
        <div className="mt-2 flex flex-col gap-2.5">{children}</div>
      </div>
    </li>
  );
}

const SHELL: Record<ReporterOs, string> = { windows: "PowerShell", macos: "Terminal", linux: "Terminal" };
const OS_OPTIONS = [
  { value: "windows", label: "Windows" },
  { value: "macos", label: "macOS" },
  { value: "linux", label: "Linux" },
] as const;

function guessOs(): ReporterOs {
  const agent = navigator.userAgent;
  return /Mac OS X|Macintosh/.test(agent) && !/iPhone|iPad/.test(agent) ? "macos" : /Linux|X11/.test(agent) && !/Android/.test(agent) ? "linux" : "windows";
}

type Added = { id: string; name: string; token: string };

/** Name the computer, then the commands to paste there. Mounted only while open, so the token is gone once it closes. */
function AddDialog({ added, onAdded, onClose, live }: {
  added: Added | null;
  onAdded: (added: Added) => void;
  onClose: () => void;
  /** The new reporter as the server last described it. */
  live: ReporterView | undefined;
}) {
  const [name, setName] = useState("");
  const [os, setOs] = useState<ReporterOs>(guessOs);
  const [address, setAddress] = useState(() => window.location.origin);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const formId = useId();
  const server = reporterServer(address);

  const create = async () => {
    setBusy(true);
    setError(null);
    try {
      const { reporter, token } = await api<{ reporter: ReporterView; token: string }>("", "POST", { name });
      onAdded({ id: reporter.id, name: reporter.name, token });
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  };

  if (!added) {
    return (
      <Dialog
        open
        onClose={onClose}
        title="Add a computer"
        description="It needs Google's agy, signed in, and Node.js 20 or newer."
        footer={
          <>
            <Button onClick={onClose}>Cancel</Button>
            <Button variant="primary" type="submit" form={formId} busy={busy}>{busy ? "Adding" : "Continue"}</Button>
          </>
        }
      >
        <form
          id={formId}
          className="pt-1"
          onSubmit={(event) => {
            event.preventDefault();
            if (!busy) void create();
          }}
        >
          <Input
            data-autofocus
            label="Name"
            hint="Shown beside the readings it sends, such as Office PC."
            error={error}
            value={name}
            onValueChange={setName}
            maxLength={32}
            required
            autoComplete="off"
          />
        </form>
      </Dialog>
    );
  }

  const commands = server && reporterCommands(os, server, added.token);
  const received = live && live.state !== "waiting";
  return (
    <Dialog
      open
      size="lg"
      onClose={onClose}
      title={`Set up ${added.name}`}
      description="The command holds this computer's own token and is shown only now. The token can send Antigravity readings and nothing else."
      footer={<Button variant={received ? "primary" : "secondary"} onClick={onClose}>{received ? "Done" : "Close"}</Button>}
    >
      <div className="flex flex-col gap-6 pt-1">
        <div className="flex flex-wrap items-start gap-x-6 gap-y-4">
          <Segmented label="System" options={OS_OPTIONS} value={os} onValueChange={setOs} />
          <Input
            label="Address of this server"
            fieldClassName="flex-1 basis-64"
            mono
            value={address}
            onValueChange={setAddress}
            error={server ? undefined : "Use an address such as http://192.168.1.80:43127."}
            hint={server && isLoopback(server)
              ? "This address only works on the server itself. Use its network address for another computer."
              : "It must open from that computer."}
          />
        </div>
        {commands && (
          <ol className="flex flex-col gap-6">
            <Step n={1} title="Send the first report">
              <Command label={`Paste into ${SHELL[os]} on ${added.name}`} value={commands.setup} />
              <FirstReport live={live} />
            </Step>
            <Step n={2} title="Keep it running">
              <p className="text-dim">
                This prints the commands that check every five minutes. Read them, then paste them into the same window.
              </p>
              <Command label={`Then, in ${SHELL[os]}`} value={commands.schedule} />
            </Step>
          </ol>
        )}
      </div>
    </Dialog>
  );
}

function FirstReport({ live }: { live: ReporterView | undefined }) {
  const problem = live?.state === "problem";
  const received = live !== undefined && live.state !== "waiting";
  return (
    <div role="status" className="flex items-start gap-2.5 rounded-sm border border-line px-3 py-2.5">
      {!received ? (
        <>
          <Icon name="refresh" size={18} className="ui-spin mt-px text-dim" />
          <p className="text-text">Waiting for the first report…</p>
        </>
      ) : (
        <>
          <Icon name={problem ? "warn" : "ok"} size={18} className={problem ? "mt-px text-warn" : "mt-px text-ok"} />
          {problem ? (
            <div>
              <p className="font-semibold text-text">Connected, but there is no reading yet.</p>
              <p className="text-dim">
                {live.title}. {live.next} Then {live.paused ? "run the reporter there with --resume." : "paste the command again."}
              </p>
            </div>
          ) : (
            <p className="font-semibold text-text">First report received. The Antigravity feeds now show its readings.</p>
          )}
        </>
      )}
    </div>
  );
}

/**
 * Where Antigravity's limits are read: agy on this server, and other computers
 * that report theirs. Loads and refreshes itself. `onChange` is called when a
 * feed may have gained or lost its source, for a parent that lists feeds.
 */
export function ReportersPanel({ onChange }: { onChange?: () => void }) {
  const { toast } = useToast();
  const [data, setData] = useState<ReportersPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [added, setAdded] = useState<Added | null>(null);
  const [revoking, setRevoking] = useState<ReporterView | null>(null);
  const [retrying, setRetrying] = useState(false);
  const [busy, setBusy] = useState(false);
  const live = data?.reporters.find((r) => r.id === added?.id);
  const watching = adding && added !== null && (!live || live.state !== "ok");

  const load = useCallback(async () => {
    try {
      setData(await api<ReportersPayload>(""));
      setError(null);
    } catch (err) {
      setError(messageOf(err));
    }
  }, []);

  useEffect(() => {
    const tick = () => {
      if (!document.hidden) void load();
    };
    const first = window.setTimeout(tick, 0);
    const timer = window.setInterval(tick, watching ? WATCH_MS : POLL_MS);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [load, watching]);

  // Which computers have reported at all is what decides whether the feeds are shown.
  const reporting = data?.reporters.filter((r) => r.seenAt !== undefined).map((r) => r.id).join();
  const known = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (reporting === undefined) return;
    if (known.current !== undefined && known.current !== reporting) onChange?.();
    known.current = reporting;
  }, [reporting, onChange]);

  const act = async (work: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try {
      await work();
      toast({ title: done, tone: "ok" });
    } catch (err) {
      toast({ title: messageOf(err), tone: "crit" });
    } finally {
      setBusy(false);
      setRevoking(null);
      setRetrying(false);
      await load();
    }
  };

  const retry = () =>
    act(async () => {
      const { local } = await api<Pick<ReportersPayload, "local">>("/retry", "POST");
      if (local.state === "problem") throw new Error(`${local.title}. ${local.next}`);
      onChange?.();
    }, "agy was asked again");

  const paused = data?.local.paused === true;
  return (
    <Card>
      <CardHeader
        title="Where Antigravity is read"
        description="Its limits can only be read where Google's agy command is signed in: this server, another computer, or both. The newest reading is the one shown."
        icon="lift"
        actions={
          <Button
            icon="plus"
            onClick={() => {
              setAdded(null);
              setAdding(true);
            }}
          >
            Add a computer
          </Button>
        }
      />
      {error && (
        <p role="alert" className="mb-3 flex items-start gap-2 text-sm text-crit">
          <Icon name="crit" size={18} className="mt-px" />
          <span>{error}</span>
        </p>
      )}
      {data ? (
        <ul>
          <LocalRow local={data.local} now={data.now} onRetry={() => (paused ? setRetrying(true) : void retry())} />
          {data.reporters.map((r) => (
            <ReporterRow key={r.id} reporter={r} now={data.now} onRevoke={() => setRevoking(r)} />
          ))}
        </ul>
      ) : (
        !error && (
          <div aria-busy="true" className="flex flex-col gap-3 py-2">
            <Skeleton className="w-1/3" />
            <Skeleton className="w-2/3" />
          </div>
        )
      )}

      {adding && (
        <AddDialog
          added={added}
          live={live}
          onAdded={(next) => {
            setAdded(next);
            void load();
          }}
          onClose={() => {
            setAdding(false);
            setAdded(null);
          }}
        />
      )}
      <Dialog
        open={revoking !== null}
        onClose={() => setRevoking(null)}
        dismissible={!busy}
        title={`Revoke ${revoking?.name ?? ""}?`}
        description="Its next report is refused. Readings it already sent stay in the history. To bring it back, add it again."
        footer={
          <>
            <Button data-autofocus disabled={busy} onClick={() => setRevoking(null)}>Keep it</Button>
            <Button
              variant="danger"
              busy={busy}
              onClick={() => revoking && void act(() => api(`?id=${encodeURIComponent(revoking.id)}`, "DELETE"), `${revoking.name} revoked`)}
            >
              Revoke
            </Button>
          </>
        }
      />
      <Dialog
        open={retrying}
        onClose={() => setRetrying(false)}
        dismissible={!busy}
        title="Start agy again?"
        description={`${data?.local.title ?? "agy misbehaved"}. ${data?.local.next ?? ""}`}
        footer={
          <>
            <Button data-autofocus disabled={busy} onClick={() => setRetrying(false)}>Keep it paused</Button>
            <Button variant="primary" busy={busy} onClick={() => void retry()}>{busy ? "Asking agy" : "Try again"}</Button>
          </>
        }
      >
        <p className="text-dim">
          Reading the limits is normally free. If agy still misbehaves, this can cost at most one model turn, and then it is paused again.
        </p>
      </Dialog>
    </Card>
  );
}
