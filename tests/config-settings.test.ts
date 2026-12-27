import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Backup, BackupChange } from "@/lib/backup";
import { THEME_ROLES } from "@/lib/theme";
import type { Store } from "@/lib/types";

const AUTH = { "content-type": "application/json", "x-quota-token": "test-admin" };
const roles = Object.fromEntries(THEME_ROLES.map((role) => [role, "#102030"]));
const dusk = { id: "dusk", name: "Dusk", roles };

type Config = Record<string, unknown> & {
  error?: string;
  order: string[];
  feeds: { id: string; color: string; label: string; source: string }[];
};

let dir: string;
const saved = { ...process.env };

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "settings-test-"));
  process.env.STORE_DIR = dir;
  process.env.QUOTA_TOKEN = "test-admin";
  vi.resetModules();
});
afterEach(async () => {
  process.env = { ...saved };
  await rm(dir, { recursive: true, force: true });
});

async function config(method: "GET" | "PATCH" | "POST", body?: unknown): Promise<{ status: number; body: Config }> {
  const route = await import("../src/app/api/config/route");
  const res = await route[method](
    new Request("http://localhost/api/config", { method, headers: AUTH, body: body === undefined ? undefined : JSON.stringify(body) }),
  );
  return { status: res.status, body: (await res.json()) as Config };
}
const patch = (body: unknown) => config("PATCH", body);
const stored = async () => JSON.parse(await readFile(path.join(dir, "store.json"), "utf8")) as Store;

describe("PATCH /api/config, new settings", () => {
  it("reports neutral defaults and stores nothing for them", async () => {
    const { body } = await config("GET");
    expect(body).toMatchObject({
      savedThemes: [],
      programme: { mode: "off" },
      look: { face: "classic", theme: "phosphor" },
      clock: { h12: false, hideSeconds: false },
      alertPrefs: { onCrit: true, onRecover: true, onWarn: false, reminderMin: 0 },
      customOrder: false,
    });
    expect(body.order).toEqual(body.feeds.map((feed) => feed.id));
    await patch({ programme: { mode: "off" }, savedThemes: [], clock: { h12: false }, alertPrefs: { onCrit: true } });
    const store = await stored();
    for (const key of ["programme", "savedThemes", "clock", "alertPrefs", "customOrder", "theme"]) {
      expect(store).not.toHaveProperty(key);
    }
  });

  it("sets a feed colour and rejects anything but #rrggbb without writing", async () => {
    const ok = await patch({ feeds: [{ id: "claude", color: "#ABCDEF" }] });
    expect(ok.body.feeds[0]).toMatchObject({ id: "claude", color: "#abcdef" });
    for (const color of ["red", "#abc", 5, null]) {
      const bad = await patch({ title: "nope", feeds: [{ id: "claude", color }] });
      expect(bad.status).toBe(400);
      expect(bad.body.error).toMatch(/colour for claude/);
    }
    expect((await stored()).title).not.toBe("nope");
  });

  it("orders feeds, refuses a partial or repeated list, and null restores the default", async () => {
    const { body } = await config("GET");
    const reversed = [...body.order].reverse();
    expect((await patch({ order: reversed })).body).toMatchObject({ order: reversed, customOrder: true });
    for (const order of [reversed.slice(1), [...reversed.slice(1), reversed[1]], [...reversed.slice(1), "x"], "claude", [{}]]) {
      expect((await patch({ order })).status).toBe(400);
    }
    vi.resetModules();
    expect((await config("GET")).body.order).toEqual(reversed);
    expect((await patch({ order: null })).body).toMatchObject({ order: body.order, customOrder: false });
  });

  it("saves a theme and selects it in one request, then falls back when it is deleted", async () => {
    const rotate = { mode: "rotate", everyMin: 5, items: [{ face: "halo", theme: "saved:dusk" }] };
    const on = await patch({ savedThemes: [dusk], theme: "saved:dusk", programme: rotate });
    expect(on.status).toBe(200);
    expect(on.body).toMatchObject({ theme: "saved:dusk", look: { face: "halo", theme: "saved:dusk" } });
    vi.resetModules();
    expect((await config("GET")).body.theme).toBe("saved:dusk");
    const off = await patch({ savedThemes: [] });
    expect(off.body).toMatchObject({ theme: "phosphor", programme: { items: [{ face: "halo", theme: "phosphor" }] } });
  });

  it("answers 400 and writes nothing for a bad value anywhere in the request", async () => {
    await patch({ title: "before" });
    const bad = [
      { theme: "saved:dusk" },
      { theme: "nope" },
      { savedThemes: [{ ...dusk, roles: {} }] },
      { programme: { mode: "schedule", slots: [{ start: "07:30", face: "halo", theme: "saved:dusk" }] } },
      { clock: { h12: 1 } },
      { alertPrefs: { onWarn: "yes" } },
    ];
    for (const body of bad) {
      const res = await patch({ title: "after", ...body });
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(res.body.error).toBeTruthy();
    }
    expect((await stored()).title).toBe("before");
  });

  it("merges clock and alert preferences, and null resets them", async () => {
    await patch({ clock: { h12: true }, alertPrefs: { onWarn: true } });
    const both = await patch({ clock: { hideSeconds: true }, alertPrefs: { reminderMin: 30 } });
    expect(both.body).toMatchObject({
      clock: { h12: true, hideSeconds: true }, alertPrefs: { onWarn: true, onCrit: true, reminderMin: 30 },
    });
    expect((await patch({ clock: null, alertPrefs: null })).body).toMatchObject({
      clock: { h12: false, hideSeconds: false }, alertPrefs: { onWarn: false, reminderMin: 0 },
    });
  });
});

describe("/api/config/backup", () => {
  const URL_ = "http://localhost/api/config/backup";
  const download = async () => {
    const { GET } = await import("../src/app/api/config/backup/route");
    return GET(new Request(URL_, { headers: AUTH }));
  };
  const upload = async (file: unknown, query = "") => {
    const { POST } = await import("../src/app/api/config/backup/route");
    const body = typeof file === "string" ? file : JSON.stringify(file);
    const res = await POST(new Request(URL_ + query, { method: "POST", headers: AUTH, body }));
    return {
      status: res.status,
      body: (await res.json()) as { error?: string; dryRun?: boolean; changes: BackupChange[] },
    };
  };
  const backup = async () => (await (await download()).json()) as Backup;
  const limits = { hour: 10, day: 100, week: 500 };

  it("needs admin access", async () => {
    const route = await import("../src/app/api/config/backup/route");
    expect((await route.GET(new Request(URL_))).status).toBe(401);
    expect((await route.POST(new Request(URL_, { method: "POST", body: "{}" }))).status).toBe(401);
  });

  it("downloads settings and never a secret, a token or usage", async () => {
    process.env.DEVICE_TOKEN = "device-token-value";
    process.env.ANTHROPIC_ADMIN_KEY = "env-secret-value";
    const secrets = await import("../src/app/api/config/secrets/route");
    const put = await secrets.PUT(new Request("http://localhost/api/config/secrets", {
      method: "PUT", headers: AUTH,
      body: JSON.stringify({ ZAI_API_KEY: "zai-secret-value", WEBHOOK_URL: "https://ntfy.sh/secret-topic" }),
    }));
    expect(put.status).toBe(200);
    const { writeStore } = await import("../src/lib/store");
    // Even something that strayed into the store must not travel.
    await writeStore((s) => ({
      ...s,
      apiKey: "stray-secret",
      feeds: s.feeds.map((f) => ({ ...f, token: "stray-token" })),
      state: { ...s.state, claude: { windows: s.state.claude.windows, samples: { hour: [{ t: 1, used: 12345.5 }] } } },
      alerts: { claude: { level: "crit" as const, notifiedAt: 987654321 } },
    }));
    const res = await download();
    expect(res.headers.get("content-disposition")).toMatch(/^attachment; filename="usage-monitor-settings-\d{4}-\d\d-\d\d\.json"$/);
    const text = await res.text();
    for (const secret of ["test-admin", "device-token-value", "env-secret", "zai-secret", "secret-topic", "stray", "12345.5", "987654321"]) {
      expect(text).not.toContain(secret);
    }
    expect(Object.keys(JSON.parse(text) as Backup)).toEqual(["kind", "version", "exportedAt", "settings", "feeds"]);
  });

  it("a fresh download restores with no changes, however the store was set up", async () => {
    expect((await upload(await backup())).body).toEqual({ dryRun: false, changes: [] });
    await patch({
      title: "wes rig", savedThemes: [dusk], theme: "saved:dusk", face: "halo", orientation: "landscape",
      quiet: { start: "22:00", end: "07:00" }, apiOnScreens: false, clock: { h12: true },
      programme: { mode: "schedule", slots: [{ start: "08:00", face: "flood", theme: "custom" }] },
      customBg: "#000000", alertPrefs: { reminderMin: 60 }, order: [...(await config("GET")).body.order].reverse(),
    });
    await config("POST", { label: "Builds", limits });
    const before = (await config("GET")).body;
    expect((await upload(await backup())).body.changes).toEqual([]);
    expect((await config("GET")).body).toEqual(before);
  });

  it("dry run lists what a restore changes and writes nothing; the restore then does it", async () => {
    await config("POST", { label: "Old feed", limits });
    const file = await backup();
    file.settings.title = "RESTORED";
    file.settings.clock.h12 = true;
    file.settings.savedThemes = [dusk as Backup["settings"]["savedThemes"][number]];
    file.settings.theme = "saved:dusk";
    file.feeds[0].warnAt = 50;
    file.feeds = file.feeds.filter((feed) => feed.id !== "old-feed");
    file.feeds.push({ ...file.feeds[0], id: "new-feed", source: "manual", label: "New feed" });

    const before = await stored();
    const dry = await upload(file, "?dryRun=1");
    expect(dry.body.dryRun).toBe(true);
    const byKey = Object.fromEntries(dry.body.changes.map((change) => [change.key, change]));
    expect(Object.keys(byKey).sort()).toEqual(
      ["clock.h12", "feeds.claude.warnAt", "feeds.new-feed", "feeds.old-feed", "savedThemes.dusk", "theme", "title"],
    );
    expect(byKey["feeds.claude.warnAt"]).toEqual({
      key: "feeds.claude.warnAt", kind: "changed", label: "Claude: warn at", from: "70", to: "50",
    });
    expect(byKey["feeds.old-feed"].kind).toBe("removed");
    expect(byKey["feeds.new-feed"].kind).toBe("added");
    expect(await stored()).toEqual(before);

    expect((await upload(file)).body.changes).toEqual(dry.body.changes);
    const after = (await config("GET")).body;
    expect(after).toMatchObject({ title: "RESTORED", theme: "saved:dusk", clock: { h12: true } });
    expect(after.order).toContain("new-feed");
    expect(after.order).not.toContain("old-feed");
    expect(Object.keys((await stored()).state)).not.toContain("old-feed");
  });

  it("keeps usage and alert state, and keeps providers the file does not list", async () => {
    const { writeStore } = await import("../src/lib/store");
    const { applyCollectorWindows } = await import("../src/lib/quotas");
    await writeStore((s) => ({
      ...applyCollectorWindows(s, "claude", { week: { used: 44, resetAt: Date.now() + 1e8, code: "W" } }, Date.now()),
      alerts: { claude: { level: "crit" as const } },
    }));
    const file = await backup();
    file.feeds = file.feeds.filter((feed) => feed.id !== "codex").reverse();
    const { body } = await upload(file);
    expect(body.changes.map((change) => change.key)).toEqual(["order"]);
    const store = await stored();
    expect(store.state.claude.windows.week.used).toBe(44);
    expect(store.alerts).toEqual({ claude: { level: "crit" } });
    expect(store.feeds.at(-1)?.id).toBe("codex");
  });

  it("refuses a file with anything wrong in it, and applies none of it", async () => {
    const good = await backup();
    const edit = (change: (file: Backup) => void) => {
      const file = structuredClone(good);
      file.settings.title = "HALF APPLIED";
      change(file);
      return file;
    };
    const loose = (file: Backup) => file as unknown as Record<string, unknown>;
    const setting = (file: Backup) => file.settings as unknown as Record<string, unknown>;
    const bad: [unknown, RegExp][] = [
      ["{not json", /not valid JSON/],
      [null, /not a settings backup/],
      [{}, /not a settings backup/],
      [edit((f) => { loose(f).version = 2; }), /version 2/],
      [edit((f) => { loose(f).secrets = {}; }), /unknown field "secrets"/],
      [edit((f) => { setting(f).demo = true; }), /unknown field "demo"/],
      [edit((f) => { setting(f).pollIntervalMs = 1; }), /pollIntervalMs/],
      [edit((f) => { setting(f).programme = null; }), /programme/],
      [edit((f) => { setting(f).theme = "saved:gone"; }), /settings\.theme/],
      [edit((f) => { delete loose(f).feeds; }), /no list of feeds/],
      [edit((f) => { f.feeds.push(f.feeds[0]); }), /twice/],
      [edit((f) => { f.feeds.push({ ...f.feeds[0], id: "claude-2" }); }), /provider "claude" twice/],
      [edit((f) => { f.feeds[3].limits.day = 0; }), /feeds\[3\]\.limits\.day/],
      [edit((f) => { f.feeds[3].warnAt = 95; }), /feeds\[3\]: warnAt/],
      [edit((f) => { f.feeds[3].id = "__proto__"; }), /feeds\[3\]\.id/],
      [edit((f) => { f.feeds[3].id = "constructor"; }), /feeds\[3\]\.id/],
      [edit((f) => { (f.feeds[3] as Record<string, unknown>).source = "myspace"; }), /feeds\[3\]\.source/],
      [edit((f) => { f.feeds = Array.from({ length: 33 }, (_, i) => ({ ...f.feeds[0], id: `m${i}`, source: "manual" })); }), /more than 32/],
      [edit((f) => { f.feeds = Array.from({ length: 32 }, (_, i) => ({ ...f.feeds[0], id: `m${i}`, source: "manual" })); }), /limit is 32/],
    ];
    for (const [file, message] of bad) {
      for (const query of ["", "?dryRun=1"]) {
        const res = await upload(file, query);
        expect(res.status, String(message)).toBe(400);
        expect(res.body.error).toMatch(message);
      }
    }
    expect((await stored()).title).not.toBe("HALF APPLIED");
    expect(await backup()).toMatchObject({ settings: good.settings, feeds: good.feeds });
  });
});

it("keeps monthly prices admin-only and rejects invalid or duplicate billing", async () => {
  process.env.DEVICE_TOKEN = "display-token";
  process.env.CLAUDE_USAGE = "1";
  const { GET } = await import("../src/app/api/subscriptions/route");
  const url = "http://localhost/api/subscriptions";
  expect((await GET(new Request(url, { headers: { "x-quota-token": "display-token" } }))).status).toBe(401);
  for (const monthlyCents of [-1, 1.5, "20", 100_000_000]) {
    expect((await patch({ feeds: [{ id: "claude", monthlyCents }] })).status).toBe(400);
  }
  expect((await patch({ feeds: [{ id: "claude-fable", monthlyCents: 100 }] })).status).toBe(400);
  const saved = await patch({ feeds: [{ id: "claude", monthlyCents: 1999 }] });
  expect(saved.status).toBe(200);
  const report = await GET(new Request(url, { headers: AUTH }));
  expect(await report.json()).toMatchObject({ priced: 1, totalCents: 1999 });
  await patch({ feeds: [{ id: "claude", monthlyCents: null }] });
  expect((await stored()).feeds[0].monthlyCents).toBeUndefined();
});
