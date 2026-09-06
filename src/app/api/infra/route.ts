import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { NextResponse } from "next/server";
import { readSessionGuard } from "@/lib/admin-auth";

export const dynamic = "force-dynamic";

/**
 * treehouse1 infra health: the local AI services behind this box, probed on
 * loopback only. Read-tier like /api/collect (a session, or DEVICE_TOKEN once
 * that is set — the same guard, so the ESP32 path is untouched). Nothing here
 * reads .env or forwards credentials; errors are trimmed to one short line.
 */

const run = promisify(execFile);
const PROBE_MS = 2500;

type Probe = {
  name: string;
  ok: boolean;
  detail: string;
  /** Extra key/values for the page; never secrets. */
  fields?: Record<string, string | number>;
};

const trim = (message: string) => message.replace(/\s+/g, " ").slice(0, 120);

async function getJson(url: string): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PROBE_MS);
  try {
    const res = await fetch(url, { signal: controller.signal, cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

const rec = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" ? (value as Record<string, unknown>) : {};

async function probeOpenViking(): Promise<Probe> {
  try {
    const body = rec(await getJson("http://127.0.0.1:1933/health"));
    const healthy = body.healthy === true || body.status === "ok";
    return {
      name: "OpenViking :1933",
      ok: healthy,
      detail: healthy ? `healthy · v${String(body.version ?? "?")}` : `status ${String(body.status ?? "?")}`,
    };
  } catch (error) {
    return { name: "OpenViking :1933", ok: false, detail: trim((error as Error).message) };
  }
}

async function probeOllama(): Promise<Probe> {
  try {
    const [version, ps] = await Promise.all([
      getJson("http://127.0.0.1:11434/api/version"),
      getJson("http://127.0.0.1:11434/api/ps"),
    ]);
    const models = (Array.isArray(rec(ps).models) ? (rec(ps).models as unknown[]) : []).map(
      (m) => String(rec(m).name ?? "?"),
    );
    return {
      name: "Ollama :11434",
      ok: true,
      detail: `v${String(rec(version).version ?? "?")} · ${models.length ? `resident: ${models.join(", ")}` : "no model resident"}`,
      fields: { resident: models.length },
    };
  } catch (error) {
    return { name: "Ollama :11434", ok: false, detail: trim((error as Error).message) };
  }
}

async function probeComfyUI(): Promise<Probe> {
  try {
    const q = rec(await getJson("http://127.0.0.1:8188/queue"));
    const running = Array.isArray(q.queue_running) ? q.queue_running.length : 0;
    const pending = Array.isArray(q.queue_pending) ? q.queue_pending.length : 0;
    return {
      name: "ComfyUI :8188",
      ok: true,
      detail: running + pending === 0 ? "idle" : `running ${running} · pending ${pending}`,
      fields: { running, pending },
    };
  } catch (error) {
    return { name: "ComfyUI :8188", ok: false, detail: trim((error as Error).message) };
  }
}

async function probeGpu(): Promise<Probe> {
  try {
    const { stdout } = await run(
      "nvidia-smi",
      ["--query-gpu=name,memory.used,memory.total,utilization.gpu,temperature.gpu", "--format=csv,noheader,nounits"],
      { timeout: PROBE_MS },
    );
    const [name, used, total, util, temp] = stdout.trim().split(",").map((s) => s.trim());
    const usedMb = Number(used);
    const totalMb = Number(total);
    return {
      name: `GPU · ${name}`,
      ok: Number.isFinite(usedMb),
      detail: `${(usedMb / 1024).toFixed(1)} / ${(totalMb / 1024).toFixed(1)} GB · ${util}% · ${temp}°C`,
      fields: { usedMb, totalMb, utilPct: Number(util), tempC: Number(temp) },
    };
  } catch (error) {
    return { name: "GPU", ok: false, detail: trim((error as Error).message) };
  }
}

/** systemctl --user, with a pid-file fallback for the gateway when the bus is out of reach. */
async function probeUnits(): Promise<Probe[]> {
  const units = ["hermes-gateway-treebot", "openviking", "comfyui"];
  let states: string[] | null = null;
  try {
    const { stdout } = await run("systemctl", ["--user", "is-active", ...units], { timeout: PROBE_MS });
    states = stdout.trim().split("\n");
  } catch (error) {
    // is-active exits non-zero when any unit is inactive; the states are still on stdout.
    const out = (error as { stdout?: string }).stdout;
    if (typeof out === "string" && out.trim()) states = out.trim().split("\n");
  }
  if (states && states.length === units.length) {
    return units.map((unit, i) => ({
      name: `${unit}.service`,
      ok: states![i] === "active",
      detail: states![i],
    }));
  }
  // Fallback: the gateway writes its pid next to its profile.
  try {
    const pid = (await fs.readFile(path.join(os.homedir(), ".hermes/profiles/treebot/gateway.pid"), "utf8")).trim();
    await fs.access(`/proc/${pid}`);
    return [{ name: "hermes-gateway-treebot.service", ok: true, detail: `pid ${pid} alive (systemctl unavailable)` }];
  } catch {
    return [{ name: "hermes-gateway-treebot.service", ok: false, detail: "systemctl unavailable and no live pid file" }];
  }
}

/** The treehouse1 GPU mutex (~/.local/bin/gpu-lock): flock on a runtime file. */
async function probeGpuLock(): Promise<Probe> {
  const lock = `${process.env.XDG_RUNTIME_DIR ?? `/run/user/${process.getuid?.() ?? 1000}`}/treehouse1-gpu.lock`;
  try {
    await fs.access(lock);
  } catch {
    return { name: "GPU lock", ok: true, detail: "free (never taken)" };
  }
  try {
    await run("flock", ["-n", "-x", lock, "true"], { timeout: PROBE_MS });
    return { name: "GPU lock", ok: true, detail: "free" };
  } catch {
    const holder = await fs.readFile(`${lock}.holder`, "utf8").catch(() => "");
    return { name: "GPU lock", ok: true, detail: `HELD · ${trim(holder) || "holder unknown"}` };
  }
}

export async function GET(request: Request) {
  const denied = readSessionGuard(request);
  if (denied) return denied;
  const [openviking, ollama, comfyui, gpu, lock, units] = await Promise.all([
    probeOpenViking(),
    probeOllama(),
    probeComfyUI(),
    probeGpu(),
    probeGpuLock(),
    probeUnits(),
  ]);
  return NextResponse.json(
    { checkedAt: Date.now(), services: [openviking, ollama, comfyui], gpu, lock, units },
    { headers: { "Cache-Control": "no-store" } },
  );
}
