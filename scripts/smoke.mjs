#!/usr/bin/env node

const BASE = process.env.SMOKE_BASE ?? "http://127.0.0.1:43127";
const TOKEN = process.env.QUOTA_TOKEN;

let done = 0;
let passed = 0;

function check(name, cond, detail = "") {
  done++;
  const good = Boolean(cond);
  if (good) passed++;
  console.log(`[${good ? "ok" : "fail"}] ${name}${!good && detail ? ` (${detail})` : ""}`);
  if (!good) {
    console.log(`smoke: ${passed}/${done} checks passed`);
    process.exit(1);
  }
}

async function json(path, { method = "GET", body, headers = {} } = {}) {
  const res = await fetch(BASE + path, {
    method,
    headers: body === undefined ? headers : { "Content-Type": "application/json", ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, data: await res.json().catch(() => null) };
}

const authHeaders = TOKEN ? { "X-Quota-Token": TOKEN } : {};

console.log(`smoke: ${BASE}${TOKEN ? " (QUOTA_TOKEN set)" : ""}`);

try {
  if (TOKEN) {
    const rejected = await json("/api/settings", { method: "PATCH", body: {} });
    check("mutating /api/settings without token rejected", rejected.status === 401, `got ${rejected.status}`);
  }

  const snap = await json("/api/snapshot");
  check("GET /api/snapshot -> 200 JSON", snap.status === 200, `got ${snap.status}`);
  check("snapshot has feeds array", Array.isArray(snap.data?.feeds));
  const feedId = snap.data?.feeds?.[0]?.id;
  check("first feed id captured", typeof feedId === "string" && feedId.length > 0);

  const dev = await json("/api/device");
  check("GET /api/device -> 200 JSON", dev.status === 200, `got ${dev.status}`);
  check("device payload has numeric i", typeof dev.data?.i === "number" && Number.isFinite(dev.data.i));
  check("device payload has string t", typeof dev.data?.t === "string");

  const ingest = await json("/api/ingest", {
    method: "POST",
    body: { feedId, amount: 1 },
    headers: authHeaders,
  });
  check("POST /api/ingest -> 200", ingest.status === 200, `got ${ingest.status}`);
  check("ingest ok:true", ingest.data?.ok === true);

  const settings = await json("/api/settings", {
    method: "PATCH",
    body: { cycle: true },
    headers: authHeaders,
  });
  check("PATCH /api/settings -> 200", settings.status === 200, `got ${settings.status}`);

  console.log(`smoke: ${passed}/${done} checks passed`);
} catch (err) {
  const code = err?.cause?.code ?? err?.code;
  if (code === "ECONNREFUSED") {
    console.log(`[fail] no server listening at ${BASE} — start it first with \`npm run dev\``);
  } else {
    console.log(`[fail] unexpected error: ${err?.message ?? err}`);
  }
  console.log(`smoke: ${passed}/${done} checks passed`);
  process.exit(1);
}
