#!/usr/bin/env node
// Run writes only against a child we launch with disposable storage, credentials
// and HOME. Never inherit a caller's server URL, provider keys, or .env files.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const reservation = createServer().listen(0, "127.0.0.1");
await once(reservation, "listening");
const port = reservation.address().port;
reservation.close();
const home = await mkdtemp(join(tmpdir(), "monitor-check-"));
const base = "http://127.0.0.1:" + port;
const env = {
  PATH: process.env.PATH, HOME: home, USERPROFILE: home, STORE_DIR: join(home, "state"),
  NEXT_TELEMETRY_DISABLED: "1", QUOTA_TOKEN: randomUUID(), DEVICE_TOKEN: randomUUID(),
  SMOKE_BASE: base, MONITOR_ORIGIN: base, MONITOR_TELEGRAM_CREDENTIALS: "1", CREDENTIALS_DIRECTORY: home,
};
let server;
try {
  // Only synthetic credentials. Confirm startup wiring without sending any message.
  await writeFile(join(home, "telegram-token"), "123456:" + "x".repeat(32));
  await writeFile(join(home, "telegram-chat"), "-123456");
  await writeFile(join(home, "telegram-topic"), "42");
  for (const dir of [".next", "public", "node_modules"]) {
    await symlink(resolve(dir), join(home, dir), "junction");
  }
  server = spawn(process.execPath, [resolve("node_modules/next/dist/bin/next"), "start", "-H", "127.0.0.1", "-p", String(port)], {
    cwd: home, env, stdio: ["ignore", "ignore", "inherit"],
  });
  const read = (path, init) => fetch(base + path, { redirect: "error", signal: AbortSignal.timeout(8000), ...init });
  for (let n = 0; n < 60; n++) {
    assert.equal(server.exitCode, null);
    if ((await read("/api/auth/status").catch(() => null))?.ok) break;
    await delay(250);
  }
  assert.equal(server.exitCode, null);
  // The heartbeat must run even before a display asks. Passive probes cannot start it.
  const headers = { "X-Quota-Token": env.QUOTA_TOKEN, "Content-Type": "application/json" };
  let checked = null;
  for (let i = 0; i < 50 && checked === null; i++) {
    const health = await read("/api/health?passive=1", { headers });
    assert.equal(health.status, 200);
    checked = (await health.json()).checkedAt;
    if (checked === null) await delay(250);
  }
  assert.equal(typeof checked, "number", "no unattended collection");
  const page = await read("/");
  const nonce = page.headers.get("content-security-policy")?.match(/script-src [^;]*'nonce-([^']+)'/)?.[1];
  assert.ok(nonce);
  const scripts = (await page.text()).match(/<script\b[^>]*>/g) ?? [];
  assert.ok(scripts.some((tag) => tag.includes('nonce="' + nonce + '"')));
  assert.ok(scripts.every((tag) => tag.includes('src=') || tag.includes('nonce="' + nonce + '"')));
  assert.equal((await read("/api/device")).status, 401);
  assert.equal((await read("/api/config", { headers: { "X-Quota-Token": env.DEVICE_TOKEN } })).status, 401);
  const config = async () => (await read("/api/config", { headers })).json();
  const before = await config();
  const alerts = await (await read("/api/alerts", { headers })).json();
  assert.equal(alerts.destinations.length, 1);
  assert.equal(alerts.destinations[0].service, "telegram");
  assert.equal(alerts.destinations[0].problem, undefined);
  assert.equal(alerts.destinations[0].env, true);
  for (let i = 0; i < 2; i++) {
    const smoke = spawn(process.execPath, [resolve("scripts/smoke.mjs")], { env, stdio: "inherit" });
    assert.equal((await once(smoke, "exit"))[0], 0);
  }
  assert.deepEqual((await config()).feeds, before.feeds);
  const post = (path, body) => read(path, { method: "POST", headers, body: JSON.stringify(body) });
  const created = await post("/api/config", { label: "Integration", short: "CHECK", limits: { hour: 1, day: 2, week: 3 } });
  assert.equal(created.status, 200);
  const feedId = (await created.json()).feeds.find((f) => f.short === "CHECK")?.id;
  assert.ok(feedId);
  assert.equal((await read("/api/subscriptions", { headers: { "X-Quota-Token": env.DEVICE_TOKEN } })).status, 401);
  const priced = await read("/api/config", { method: "PATCH", headers, body: JSON.stringify({ feeds: [{ id: feedId, monthlyCents: 1234 }] }) });
  assert.equal(priced.status, 200);
  const subscriptions = await (await read("/api/subscriptions", { headers })).json();
  assert.equal(subscriptions.plans.find(plan => plan.id === feedId)?.cents, 1234);
  assert.equal(subscriptions.totalCents, 1234);
  assert.equal((await post("/api/ingest", { feedId, amount: 0.25 })).status, 200);
  assert.equal((await read("/api/config?id=" + encodeURIComponent(feedId), { headers, method: "DELETE" })).status, 200);
  assert.deepEqual((await config()).feeds, before.feeds);
  console.log("Isolated integration checks passed.");
} finally {
  if (server && server.exitCode === null && !server.signalCode) {
    const closed = once(server, "exit");
    server.kill();
    await closed;
  }
  await rm(home, { recursive: true, force: true });
}
