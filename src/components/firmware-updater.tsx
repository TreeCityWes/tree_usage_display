"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { phosphor } from "@/lib/theme";

/**
 * /config panel for over-the-network firmware updates: pick the app .bin, see
 * the server's checks, then release it with the board's OTA password. The
 * board downloads it on its next poll, verifies it and reboots; if the new
 * build cannot reach the server it rolls back by itself.
 */

type Check = { label: string; ok: boolean; detail?: string };

type DeviceReport = {
  id: string;
  version: string;
  digest: string;
  result?: string;
  seenAt: number;
};

type Status = {
  slotBytes: number;
  staged: {
    size: number;
    sha256: string;
    digest: string;
    version: string;
    built: string;
    board: string;
    uploadedAt: number;
    armed: boolean;
    armedAt: number | null;
  } | null;
  devices: DeviceReport[];
};

const POLL_MS = 5000;

const RESULT_TEXT: Record<string, string> = {
  ok: "updated",
  "err:auth": "refused: OTA password does not match this board",
  "err:no-ota-password": "refused: this board has no OTA password (set one in its setup portal)",
  "err:sha": "download damaged (SHA-256 mismatch); will retry later",
  "err:size": "download size was wrong; will retry later",
  "err:short": "download stopped early; will retry later",
  "err:too-big": "image does not fit this board's update slot",
  "err:write": "flash write failed",
  "err:verify": "the board rejected the image after download",
  "err:begin": "could not start the update",
  "rolled-back": "new firmware failed to reach the server, so the board went back to the previous version",
};

function resultText(result?: string): string {
  if (!result) return "";
  if (RESULT_TEXT[result]) return RESULT_TEXT[result];
  if (result.startsWith("err:http")) return `download failed (${result.slice(4)}); will retry later`;
  return result;
}

function ago(ms: number): string {
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  return `${Math.round(s / 3600)}h ago`;
}

function Button({
  children,
  onClick,
  disabled,
  tone = "default",
}: {
  children: React.ReactNode;
  onClick: () => void;
  disabled?: boolean;
  tone?: "default" | "quiet" | "danger";
}) {
  const color = tone === "quiet" ? phosphor.dim : tone === "danger" ? phosphor.crit : phosphor.glow;
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="h-10 shrink-0 rounded-sm px-3 text-[11px] tracking-[0.14em] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--ring)] disabled:opacity-40"
      style={{ background: "transparent", border: `1px solid ${color}44`, color }}
    >
      {children}
    </button>
  );
}

export function FirmwareUpdater() {
  const [status, setStatus] = useState<Status | null>(null);
  const [checks, setChecks] = useState<Check[] | null>(null);
  const [fileName, setFileName] = useState("");
  const [otaPassword, setOtaPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const passwordId = useId();

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/firmware", { cache: "no-store" });
      if (res.ok) setStatus((await res.json()) as Status);
    } catch {
      // Transient; the next poll retries.
    }
  }, []);

  useEffect(() => {
    const kick = window.setTimeout(() => void load(), 0);
    const timer = window.setInterval(() => void load(), POLL_MS);
    return () => {
      window.clearTimeout(kick);
      window.clearInterval(timer);
    };
  }, [load]);

  const upload = useCallback(
    async (file: File) => {
      setError(null);
      setNote(null);
      setChecks(null);
      setFileName(file.name);
      if (!file.name.toLowerCase().endsWith(".bin")) {
        setError("Pick a .bin firmware file.");
        return;
      }
      if (status && file.size > status.slotBytes) {
        setError(`That file is ${file.size} bytes; the board's update slot holds ${status.slotBytes}. Is it the factory image? Use the app image.`);
        return;
      }
      setBusy(true);
      try {
        const res = await fetch("/api/firmware", {
          method: "POST",
          headers: { "content-type": "application/octet-stream" },
          body: file,
        });
        const body = (await res.json().catch(() => null)) as (Status & { error?: string; checks?: Check[] }) | null;
        if (body?.checks) setChecks(body.checks);
        if (!res.ok) {
          setError(body?.error || `Upload failed (${res.status}).`);
          return;
        }
        if (body) setStatus(body);
        setNote("Checks passed. Enter the board's OTA password to send it.");
      } catch {
        setError("Cannot reach the server.");
      } finally {
        setBusy(false);
        if (fileRef.current) fileRef.current.value = "";
      }
    },
    [status],
  );

  const arm = useCallback(async () => {
    setError(null);
    setBusy(true);
    try {
      const res = await fetch("/api/firmware/arm", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ otaPassword }),
      });
      const body = (await res.json().catch(() => null)) as (Status & { error?: string }) | null;
      if (!res.ok) {
        setError(body?.error || `Failed (${res.status}).`);
        return;
      }
      if (body) setStatus(body);
      setOtaPassword("");
      setNote("Sent. Boards pick it up on their next poll (within about 10 seconds), install it and restart.");
    } catch {
      setError("Cannot reach the server.");
    } finally {
      setBusy(false);
    }
  }, [otaPassword]);

  const cancel = useCallback(async () => {
    setError(null);
    setBusy(true);
    try {
      const res = await fetch("/api/firmware", { method: "DELETE" });
      if (res.ok) setStatus((await res.json()) as Status);
      setChecks(null);
      setFileName("");
      setNote("Update cancelled. Boards that already installed it keep the new version.");
    } catch {
      setError("Cannot reach the server.");
    } finally {
      setBusy(false);
    }
  }, []);

  const staged = status?.staged ?? null;
  const devices = status?.devices ?? [];
  const passwordOk = otaPassword.length >= 8 && otaPassword.length <= 32;

  return (
    <section className="rounded-sm p-4" style={{ background: phosphor.panel, border: `1px solid ${phosphor.line}` }}>
      <h2 className="text-[11px] tracking-[0.22em]" style={{ color: phosphor.accent }}>
        FIRMWARE UPDATE
      </h2>
      <p className="mt-1 mb-3 text-[11px]" style={{ color: phosphor.dim }}>
        Update the display over Wi-Fi, no USB cable. Pick the <b>app</b> image
        (<code>public/firmware/usage-monitor-app.bin</code> after <code>npm run firmware:bundle</code>,
        or <code>firmware/.pio/build/cyd/firmware.bin</code>), not the factory image. The server checks
        it first; the board then checks it again with its OTA password and SHA-256, and goes back to
        the old version by itself if the new one cannot reach this server.
      </p>

      <div className="flex flex-wrap items-center gap-3">
        <input
          ref={fileRef}
          type="file"
          accept=".bin,application/octet-stream"
          className="sr-only"
          id="firmware-file"
          disabled={busy}
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) void upload(file);
          }}
        />
        <label
          htmlFor="firmware-file"
          className="flex h-10 cursor-pointer items-center rounded-sm px-3 text-[11px] tracking-[0.14em]"
          style={{ border: `1px solid ${phosphor.glow}44`, color: phosphor.glow, opacity: busy ? 0.4 : 1 }}
        >
          {busy ? "WORKING…" : "CHOOSE .BIN FILE"}
        </label>
        {fileName && (
          <span className="text-[11px]" style={{ color: phosphor.dim }}>
            {fileName}
          </span>
        )}
      </div>

      {checks && (
        <ul className="mt-3 flex flex-col gap-1" aria-label="Firmware checks">
          {checks.map((check) => (
            <li key={check.label} className="text-[12px]" style={{ color: check.ok ? phosphor.glow : phosphor.crit }}>
              {check.ok ? "✓" : "✗"} {check.label}
              {check.detail && (
                <span style={{ color: phosphor.dim }}> — {check.detail}</span>
              )}
            </li>
          ))}
        </ul>
      )}

      {staged && (
        <div className="mt-3 rounded-sm p-3" style={{ background: phosphor.well, border: `1px solid ${phosphor.line}` }}>
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <span className="text-[12px]" style={{ color: phosphor.text }}>
              Version {staged.version} · built {staged.built} · {(staged.size / 1024).toFixed(0)} KB
            </span>
            <span className="text-[11px] tracking-[0.14em]" style={{ color: staged.armed ? phosphor.warn : phosphor.dim }}>
              {staged.armed ? "SENT TO DEVICES" : "CHECKED, NOT SENT"}
            </span>
          </div>
          <p className="mt-1 break-all font-mono text-[10px]" style={{ color: phosphor.dim }}>
            sha256 {staged.sha256}
          </p>

          {!staged.armed && (
            <div className="mt-3 flex flex-wrap items-end gap-2">
              <label className="flex min-w-[220px] flex-1 flex-col gap-1" htmlFor={passwordId}>
                <span className="text-[11px] tracking-[0.16em]" style={{ color: phosphor.dim }}>
                  BOARD&apos;S OTA PASSWORD (FROM ITS SETUP PORTAL)
                </span>
                <input
                  id={passwordId}
                  type="password"
                  autoComplete="off"
                  value={otaPassword}
                  maxLength={32}
                  onChange={(event) => setOtaPassword(event.target.value)}
                  className="h-8 rounded-sm px-2 text-[13px] outline-none focus:ring-1"
                  style={{ background: phosphor.well, border: `1px solid ${phosphor.line}`, color: phosphor.text }}
                />
              </label>
              <Button disabled={busy || !passwordOk} onClick={() => void arm()}>
                SEND TO DEVICE
              </Button>
            </div>
          )}
          <div className="mt-3">
            <Button tone="quiet" disabled={busy} onClick={() => void cancel()}>
              {staged.armed ? "STOP OFFERING THIS UPDATE" : "DISCARD FILE"}
            </Button>
          </div>
        </div>
      )}

      {error && (
        <p role="alert" className="mt-2 text-[12px]" style={{ color: phosphor.crit }}>
          {error}
        </p>
      )}
      {note && !error && (
        <p className="mt-2 text-[12px]" style={{ color: phosphor.dim }}>
          {note}
        </p>
      )}

      <h3 className="mt-4 mb-2 text-[11px] tracking-[0.22em]" style={{ color: phosphor.dim }}>
        BOARDS
      </h3>
      {devices.length === 0 ? (
        <p className="text-[11px]" style={{ color: phosphor.dim }}>
          No board has reported its firmware yet. Boards running a build older than the web updater
          do not report; flash this version once over USB (or with ArduinoOTA) and they will appear here.
        </p>
      ) : (
        <ul className="flex flex-col gap-1">
          {devices.map((device) => {
            const current = staged && device.digest === staged.digest;
            const pending = staged?.armed && !current;
            return (
              <li key={device.id} className="text-[12px]" style={{ color: phosphor.text }}>
                <span className="font-mono">{device.id}</span>{" "}
                <span style={{ color: phosphor.dim }}>
                  v{device.version} · seen {ago(device.seenAt)}
                </span>{" "}
                {current && <span style={{ color: phosphor.glow }}>· running the uploaded build</span>}
                {pending && !device.result?.startsWith("err") && (
                  <span style={{ color: phosphor.warn }}>· update waiting for next poll</span>
                )}
                {device.result && device.result !== "ok" && (
                  <span style={{ color: device.result.startsWith("err") || device.result === "rolled-back" ? phosphor.crit : phosphor.dim }}>
                    {" "}· {resultText(device.result)}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
