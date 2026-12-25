#!/usr/bin/env node
import assert from "node:assert/strict";

const base = new URL(process.env.SMOKE_BASE || "http://127.0.0.1:43127");
const token = process.env.DEVICE_TOKEN || process.env.QUOTA_TOKEN;
const headers = token ? { "X-Quota-Token": token } : {};
async function check(path, valid, expected = 200) {
  const res = await fetch(new URL(path, base), {
    headers: path.startsWith("/api/") ? headers : {},
    redirect: "error", signal: AbortSignal.timeout(10_000),
  });
  assert.equal(res.status, expected, path + " returned HTTP " + res.status);
  const data = path.startsWith("/api/") ? await res.json() : await res.text();
  assert.ok(valid(data), "Unexpected response from " + path);
  console.log("[ok]", path);
}

await check("/api/health?passive=1", (h) => typeof h.ok === "boolean" && typeof h.ready === "boolean");
await check("/api/device?passive=1", (p) => Array.isArray(p.f) && typeof p.i === "number" && typeof p.t === "string");
for (const path of ["/api/snapshot?passive=1", "/api/history?days=1"]) {
  await check(path, (data) => token ? Array.isArray(data.feeds) : Boolean(data.error), token ? 200 : 401);
}
for (const page of ["/", "/display", "/insights", "/guide", "/overlay"]) {
  await check(page, (html) => html.includes("<html"));
}
