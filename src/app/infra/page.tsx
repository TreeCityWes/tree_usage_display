"use client";

import { useEffect, useState } from "react";
import { AuthGate } from "@/components/auth-gate";
import { SiteNav } from "@/components/site-nav";
import { phosphor } from "@/lib/theme";

/**
 * treehouse1 infra tab: the local AI services this box runs for TreeBot,
 * polled every 5 s from /api/infra (loopback probes only). Read-only; there
 * are no controls here on purpose — restarts stay in the shell.
 */

type Probe = { name: string; ok: boolean; detail: string; fields?: Record<string, string | number> };
type Infra = { checkedAt: number; services: Probe[]; gpu: Probe; lock: Probe; units: Probe[] };

const POLL_MS = 5000;

function Row({ probe }: { probe: Probe }) {
  return (
    <div
      className="flex items-baseline justify-between gap-3 rounded-sm px-3 py-2"
      style={{ background: phosphor.well, border: `1px solid ${phosphor.line}` }}
    >
      <span className="flex items-center gap-2 text-[12px]" style={{ color: phosphor.text }}>
        <span className="size-2 rounded-full" style={{ background: probe.ok ? phosphor.glow : phosphor.crit }} />
        {probe.name}
      </span>
      <span className="truncate font-mono text-[11px]" style={{ color: probe.ok ? phosphor.dim : phosphor.crit }}>
        {probe.detail}
      </span>
    </div>
  );
}

function GpuRow({ gpu }: { gpu: Probe }) {
  const used = Number(gpu.fields?.usedMb ?? 0);
  const total = Number(gpu.fields?.totalMb ?? 0);
  const pct = total > 0 ? Math.min(100, Math.round((used / total) * 100)) : 0;
  const barColor = pct >= 90 ? phosphor.crit : pct >= 70 ? phosphor.warn : phosphor.glow;
  return (
    <div className="rounded-sm px-3 py-2" style={{ background: phosphor.well, border: `1px solid ${phosphor.line}` }}>
      <div className="flex items-baseline justify-between gap-3">
        <span className="flex items-center gap-2 text-[12px]" style={{ color: phosphor.text }}>
          <span className="size-2 rounded-full" style={{ background: gpu.ok ? phosphor.glow : phosphor.crit }} />
          {gpu.name}
        </span>
        <span className="font-mono text-[11px]" style={{ color: gpu.ok ? phosphor.dim : phosphor.crit }}>
          {gpu.detail}
        </span>
      </div>
      {gpu.ok && (
        <div className="mt-2 h-1.5 w-full rounded-sm" style={{ background: phosphor.panel }}>
          <div className="h-full rounded-sm" style={{ width: `${pct}%`, background: barColor }} />
        </div>
      )}
    </div>
  );
}

function Section({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <section className="rounded-sm p-3" style={{ background: phosphor.panel, border: `1px solid ${phosphor.line}` }}>
      <p className="mb-2 text-[10px] tracking-[0.3em]" style={{ color: phosphor.accent }}>
        {label}
      </p>
      <div className="flex flex-col gap-1.5">{children}</div>
    </section>
  );
}

function InfraPanel() {
  const [data, setData] = useState<Infra | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const res = await fetch("/api/infra", { cache: "no-store" });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const next = (await res.json()) as Infra;
        if (!cancelled) {
          setData(next);
          setError(null);
        }
      } catch (e) {
        if (!cancelled) setError((e as Error).message);
      }
    };
    void load();
    const poll = setInterval(() => void load(), POLL_MS);
    const tick = setInterval(() => setNow(Date.now()), 1000);
    void fetch("/api/config", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((cfg) => {
        if (!cancelled && cfg && typeof cfg.title === "string") setTitle(cfg.title);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      clearInterval(poll);
      clearInterval(tick);
    };
  }, []);

  const age = data ? Math.max(0, Math.round((now - data.checkedAt) / 1000)) : null;
  const allOk = data ? [...data.services, data.gpu, ...data.units].every((p) => p.ok) : false;

  return (
    <main className="mx-auto flex w-full max-w-3xl flex-col gap-4 p-4" style={{ color: phosphor.text }}>
      <SiteNav title={title || "USAGE MONITOR"} active="infra" />
      <div className="flex items-baseline justify-between text-[11px] tracking-[0.2em]">
        <span style={{ color: allOk ? phosphor.glow : phosphor.warn }}>
          {data ? (allOk ? "ALL SYSTEMS NOMINAL" : "ATTENTION") : "PROBING…"}
        </span>
        <span className="font-mono" style={{ color: phosphor.dim }}>
          {error ? `poll failed: ${error}` : age === null ? "" : `checked ${age}s ago · every ${POLL_MS / 1000}s`}
        </span>
      </div>
      {data && (
        <>
          <Section label="SERVICES · LOOPBACK">
            {data.services.map((p) => (
              <Row key={p.name} probe={p} />
            ))}
          </Section>
          <Section label="GPU">
            <GpuRow gpu={data.gpu} />
            <Row probe={data.lock} />
          </Section>
          <Section label="SYSTEMD --USER">
            {data.units.map((p) => (
              <Row key={p.name} probe={p} />
            ))}
          </Section>
        </>
      )}
      <p className="text-[10px]" style={{ color: phosphor.dim }}>
        Ollama and OpenViking are loopback-only by design; ComfyUI also serves the LAN UI on 192.168.1.80:8188.
        Restart with <span className="font-mono">systemctl --user restart &lt;unit&gt;</span> (Ollama is a system unit).
      </p>
    </main>
  );
}

export default function InfraPage() {
  return (
    <AuthGate>
      <InfraPanel />
    </AuthGate>
  );
}
