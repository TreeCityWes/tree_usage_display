"use client";

import { useRef, useState, type FormEvent, type ReactNode } from "react";
import { useBoards } from "@/components/settings/use-boards";
import { useConfig } from "@/components/settings/use-config";
import { Button, Card, CardHeader, CopyButton, Disclosure, Icon, PasswordInput, StatusIcon } from "@/components/ui";
import { updateStep, type FirmwareStatus } from "@/lib/boards";
import { OTA_PASSWORD_MAX, OTA_PASSWORD_MIN } from "@/lib/firmware-limits";
import { isLoopback } from "@/lib/reach";
import { cn } from "@/lib/utils";

/**
 * Over-the-network firmware updates: pick the app .bin, see the server's
 * checks, then release it with the board's OTA password. The board downloads it
 * on its next poll, verifies it and reboots; if the new build cannot reach the
 * server it rolls back by itself.
 */

type Check = { label: string; ok: boolean; detail?: string };

const APP_IMAGE = "public/firmware/usage-monitor-app.bin";

function Step({ n, title, state, children }: { n: number; title: string; state: "done" | "now" | "later"; children?: ReactNode }) {
  return (
    <li aria-current={state === "now" ? "step" : undefined} className="relative pb-6 pl-12 last:pb-0 before:absolute before:top-9 before:bottom-1 before:left-4 before:w-px before:bg-line last:before:hidden">
      <span
        className={cn(
          "t-num absolute top-0 left-0 grid size-8 place-items-center rounded-full border text-base",
          state === "done" ? "border-ok/50 bg-soft-ok text-ok" : state === "now" ? "border-primary bg-primary text-on-primary" : "border-line bg-well text-dim",
        )}
      >
        {state === "done" ? <Icon name="check" size={16} title="Done" /> : n}
      </span>
      <h3 className={cn("pt-1 font-heading text-base font-semibold", state === "later" ? "text-dim" : "text-text")}>{title}</h3>
      {children && <div className="mt-1.5 text-sm text-dim">{children}</div>}
    </li>
  );
}

export function FirmwareUpdater() {
  const { status, setStatus } = useBoards();
  const { origin } = useConfig();
  const plain = origin.startsWith("http:") && !isLoopback(origin);
  const [checks, setChecks] = useState<Check[] | null>(null);
  const [fileName, setFileName] = useState("");
  const [approval, setApproval] = useState({ sha256: "", password: "" });
  const sha256 = status?.staged?.sha256 ?? "";
  const otaPassword = approval.sha256 === sha256 ? approval.password : "";
  const setOtaPassword = (password: string) => setApproval({ sha256, password });
  const [busy, setBusy] = useState<"upload" | "send" | "cancel" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const upload = async (file: File) => {
    setError(null);
    setNote(null);
    setChecks(null);
    setFileName(file.name);
    if (!file.name.toLowerCase().endsWith(".bin")) {
      setError(`“${file.name}” is not a firmware file. Pick one that ends in .bin.`);
      return;
    }
    if (status && file.size > status.slotBytes) {
      setError("That file is too large for the display. It may be the factory image, which is only for the first install over USB. Use the app image.");
      return;
    }
    setBusy("upload");
    try {
      const res = await fetch("/api/firmware", {
        method: "POST",
        headers: { "content-type": "application/octet-stream" },
        body: file,
      });
      const body = (await res.json().catch(() => null)) as (FirmwareStatus & { error?: string; checks?: Check[] }) | null;
      if (body?.checks) setChecks(body.checks);
      if (!res.ok) {
        setError(body?.error || `The server did not take the file (${res.status}).`);
        return;
      }
      if (body) setStatus(body);
    } catch {
      setError("The server did not answer. Check that it is running, then try again.");
    } finally {
      setBusy(null);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const arm = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    if (otaPassword.length < OTA_PASSWORD_MIN) {
      setError(`An update password has at least ${OTA_PASSWORD_MIN} characters. It is the one you chose on the display's setup page.`);
      return;
    }
    setError(null);
    setBusy("send");
    try {
      const res = await fetch("/api/firmware/arm", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ otaPassword, sha256 }),
      });
      const body = (await res.json().catch(() => null)) as (FirmwareStatus & { error?: string }) | null;
      if (!res.ok) {
        setError(body?.error || `The server could not send it (${res.status}).`);
        return;
      }
      if (body) setStatus(body);
      setOtaPassword("");
    } catch {
      setError("The server did not answer. Check that it is running, then try again.");
    } finally {
      setBusy(null);
    }
  };

  const cancel = async () => {
    const sent = status?.staged?.armed;
    setError(null);
    setBusy("cancel");
    try {
      const res = await fetch("/api/firmware", { method: "DELETE" });
      if (!res.ok) {
        setError(`The server could not remove the file (${res.status}).`);
        return;
      }
      setStatus((await res.json()) as FirmwareStatus);
      setChecks(null);
      setFileName("");
      setNote(sent ? "Update stopped. Displays that already installed it keep the new version." : "File removed.");
    } catch {
      setError("The server did not answer. Check that it is running, then try again.");
    } finally {
      setBusy(null);
    }
  };

  const staged = status?.staged ?? null;
  const devices = status?.devices ?? [];
  const step = updateStep(staged);
  const updated = staged ? devices.filter((device) => device.digest === staged.digest).length : 0;
  const allDone = step === 3 && devices.length > 0 && updated === devices.length;
  const failed = checks?.filter((check) => !check.ok) ?? [];

  return (
    <Card>
      <CardHeader title="Update over Wi-Fi" description="Puts new software on a small display without a cable. It keeps its settings." />
      <ol>
        <Step n={1} title={staged ? `Version ${staged.version} is ready` : "Choose the new version"} state={step > 1 ? "done" : "now"}>
          {staged ? (
            <p>
              Built {staged.built}, {(staged.size / 1024).toFixed(0)} KB. It passed every check.
            </p>
          ) : (
            <>
              <p>
                Pick a clean app image (0.8.1 or newer), built without secrets.h. In the project folder, <code className="t-num text-text">npm run firmware:bundle</code> makes it at:
              </p>
              <div className="mt-2 flex items-center gap-2 rounded-sm border border-edge bg-well py-1 pr-1 pl-3">
                <code className="t-num min-w-0 flex-1 break-all text-text">{APP_IMAGE}</code>
                <CopyButton value={APP_IMAGE} label="Copy file path" iconOnly />
              </div>
            </>
          )}
          <input
            ref={fileRef}
            type="file"
            accept=".bin,application/octet-stream"
            className="hidden"
            aria-label="Firmware file"
            disabled={busy !== null}
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void upload(file);
            }}
          />
          {step === 1 && (
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <Button icon="upload" busy={busy === "upload"} onClick={() => fileRef.current?.click()}>
                {busy === "upload" ? "Checking the file" : "Choose a .bin file"}
              </Button>
              {fileName && <span className="t-num min-w-0 break-all text-text">{fileName}</span>}
            </div>
          )}
          {checks && failed.length > 0 && (
            <ul className="mt-3 flex flex-col gap-1.5" aria-label="What the server checked">
              {checks.map((check) => (
                <li key={check.label} className="flex gap-2">
                  <StatusIcon state={check.ok ? "ok" : "crit"} label={check.ok ? "Passed" : "Failed"} size={18} className="mt-px" />
                  <span className="min-w-0 break-words">
                    <span className="text-text">{check.label}</span>
                    {check.detail && `: ${check.detail}`}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Step>

        <Step n={2} title={step === 3 ? "Sent" : "Send it with the update password"} state={step > 2 ? "done" : step === 2 ? "now" : "later"}>
          {step === 1 && <p>The display only accepts a version sent with the password from its setup page.</p>}
          {step === 2 && (
            <form onSubmit={(event) => void arm(event)}>
              <p>
                Type the “OTA update password” you chose on the display&apos;s setup page. The server uses it once and does not keep it.
                {plain && " This page is not encrypted, so send it only on a network you trust."}
              </p>
              <div className="mt-3 flex max-w-xl flex-col gap-3">
                <PasswordInput label="Update password" autoComplete="off" maxLength={OTA_PASSWORD_MAX} value={otaPassword} onValueChange={setOtaPassword} />
                <div className="flex flex-wrap gap-2">
                  <Button type="submit" variant="primary" busy={busy === "send"} disabled={busy === "cancel"}>
                    {busy === "send" ? "Sending" : `Send version ${staged?.version ?? ""}`}
                  </Button>
                  <Button variant="quiet" busy={busy === "cancel"} disabled={busy === "send"} onClick={() => void cancel()}>
                    Remove this file
                  </Button>
                </div>
              </div>
            </form>
          )}
        </Step>

        <Step n={3} title={allDone ? "Installed" : "The display installs it"} state={allDone ? "done" : step === 3 ? "now" : "later"}>
          {step === 3 ? (
            <>
              <p role="status" className="text-text">
                {devices.length === 0
                  ? "Waiting for a display to ask for it."
                  : allDone
                    ? `${devices.length === 1 ? "Your display runs" : `All ${devices.length} displays run`} version ${staged?.version}.`
                    : `${updated} of ${devices.length} ${devices.length === 1 ? "display" : "displays"} updated. It takes about a minute each; keep them switched on.`}
              </p>
              {!allDone && <p className="mt-1">How each one is doing is under “Your displays” above.</p>}
              <Button className="mt-3" busy={busy === "cancel"} onClick={() => void cancel()}>
                {allDone ? "Finish" : "Stop this update"}
              </Button>
            </>
          ) : (
            <p>It downloads the file, checks it again and restarts. If the new version cannot reach this server, the old one comes back by itself.</p>
          )}
        </Step>
      </ol>

      <div aria-live="polite" className="empty:hidden">
        {error && (
          <p role="alert" className="mt-5 flex gap-2 text-sm text-crit">
            <Icon name="crit" size={18} className="mt-px" />
            <span className="min-w-0 break-words">{error}</span>
          </p>
        )}
        {note && !error && <p className="mt-5 text-sm text-dim">{note}</p>}
      </div>

      {staged && (
        <Disclosure title="Technical details" className="mt-5 bg-well">
          <dl className="grid gap-x-4 gap-y-1 text-dim sm:grid-cols-[8rem_minmax(0,1fr)]">
            <dt>Board</dt>
            <dd className="t-num text-text">{staged.board}</dd>
            <dt>SHA-256</dt>
            <dd className="t-num break-all text-text">{staged.sha256}</dd>
            {checks && (
              <>
                <dt>Checks passed</dt>
                <dd className="text-text">{checks.map((check) => check.label).join(", ")}</dd>
              </>
            )}
          </dl>
        </Disclosure>
      )}
    </Card>
  );
}
