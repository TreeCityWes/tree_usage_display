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
    const rejected = await json("/api/config", { method: "PATCH", body: {} });
    check("mutating /api/config without token rejected", rejected.status === 401, `got ${rejected.status}`);
  }

  const snap = await json("/api/snapshot");
  check("GET /api/snapshot -> 200 JSON", snap.status === 200, `got ${snap.status}`);
  check("snapshot has feeds array", Array.isArray(snap.data?.feeds));
  check("first feed id captured", typeof snap.data?.feeds?.[0]?.id === "string" && snap.data.feeds[0].id.length > 0);

  const dev = await json("/api/device");
  check("GET /api/device -> 200 JSON", dev.status === 200, `got ${dev.status}`);
  check("device payload has numeric i", typeof dev.data?.i === "number" && Number.isFinite(dev.data.i));
  check("device payload has string t", typeof dev.data?.t === "string");

  const health = await json("/api/health");
  check("GET /api/health -> 200 JSON", health.status === 200 && typeof health.data?.ok === "boolean", `got ${health.status}`);

  const history = await json("/api/history?days=1", { headers: authHeaders });
  if (TOKEN) check("GET /api/history -> 200 JSON", history.status === 200 && Array.isArray(history.data?.feeds), `got ${history.status}`);
  else check("GET /api/history is closed without signing in", history.status === 401 || history.status === 403, `got ${history.status}`);

  for (const page of ["/", "/display", "/insights", "/guide", "/overlay"]) {
    const res = await fetch(BASE + page);
    check(`GET ${page} -> 200 HTML`, res.status === 200 && (await res.text()).includes("<html"), `got ${res.status}`);
  }

  // Before a password is claimed, and after, only the token may change anything from a script.
  if (!TOKEN) {
    console.log("[skip] mutating checks need QUOTA_TOKEN, the one the server was started with");
    console.log(`smoke: ${passed}/${done} checks passed`);
    process.exit(0);
  }

  // Ingest only accepts manual feeds — create one for the write path.
  const create = await json("/api/config", {
    method: "POST",
    body: {
      label: "Smoke Manual",
      short: "SMOKE",
      unit: "min",
      limits: { hour: 60, day: 600, week: 3000 },
    },
    headers: authHeaders,
  });
  const feedId =
    create.status === 200
      ? create.data?.feeds?.find((f) => f.short === "SMOKE")?.id
      : undefined;
  check("manual feed available for ingest", typeof feedId === "string" && feedId.length > 0, `create ${create.status}`);

  const ingest = await json("/api/ingest", {
    method: "POST",
    body: { feedId, amount: 1 },
    headers: authHeaders,
  });
  check("POST /api/ingest -> 200", ingest.status === 200, `got ${ingest.status}`);
  check("ingest ok:true", ingest.data?.ok === true);

  const config = await json("/api/config", {
    method: "PATCH",
    body: {},
    headers: authHeaders,
  });
  check("PATCH /api/config -> 200", config.status === 200, `got ${config.status}`);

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
