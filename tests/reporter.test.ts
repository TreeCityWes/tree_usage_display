import { spawn } from "node:child_process";
import { chmod, mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { isLoopback, reporterCommands, reporterServer } from "@/lib/reporter-commands";
import {
  AgyNotStarted,
  type AgyRun,
  buildReport,
  checkAgy,
  configDir,
  findAgy,
  installCommands,
  judgeAgyRun,
  PROBLEMS,
  takeHold,
} from "../scripts/reporter.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");
const SCRIPT = path.join(ROOT, "scripts", "reporter.mjs");
const TOKEN = `umr_0123456789ab_${"A".repeat(43)}`;
const HOUR = 3_600_000;

const ZERO = { input_tokens: 0, output_tokens: 0, thinking_tokens: 0, cache_read_tokens: 0, total_tokens: 0 };
const iso = (ms: number) => new Date(ms).toISOString();
function envelope(extra: Record<string, unknown> = {}, now = Date.now()) {
  const bucket = (id: string, window: string, left: number, reset: number) => ({ id, window, remaining_fraction: left, reset_time: iso(reset) });
  return {
    status: "SUCCESS",
    num_turns: 0,
    usage: { ...ZERO },
    command: {
      name: "usage",
      data: {
        groups: [
          { name: "Gemini Models", buckets: [bucket("gemini-5h", "5h", 0.75, now + 4 * HOUR), bucket("gemini-weekly", "weekly", 0.94, now + 90 * HOUR)] },
          { name: "Claude and GPT models", buckets: [bucket("3p-5h", "5h", 0.5, now + 5 * HOUR), bucket("3p-weekly", "weekly", 1, now + 168 * HOUR)] },
        ],
      },
    },
    ...extra,
  };
}
const ran = (stdout: string, extra: Partial<AgyRun> = {}): AgyRun => ({ stdout, code: 0, signal: null, timedOut: false, overflow: false, ...extra });
const good = () => ran(JSON.stringify(envelope()));

describe("the downloadable copy", () => {
  it("is byte for byte the script the server's own collector uses", async () => {
    const [source, copy] = await Promise.all([readFile(SCRIPT), readFile(path.join(ROOT, "public", "reporter.mjs"))]);
    expect(copy.equals(source), "run: cp scripts/reporter.mjs public/reporter.mjs").toBe(true);
  });

  it("depends on nothing but Node", async () => {
    const text = await readFile(SCRIPT, "utf8");
    const imports = [...text.matchAll(/^(?:import|\} from) .*?"([^"]+)";$/gm)].map((m) => m[1]);
    expect(imports.length).toBeGreaterThan(5);
    expect(imports.every((name) => name.startsWith("node:"))).toBe(true);
  });
});

describe("findAgy", () => {
  const having = (...files: string[]) => (p: string) => files.includes(p);
  const LOCAL = "C:\\Users\\Wes P\\AppData\\Local";
  const installed = `${LOCAL}\\agy\\bin\\agy.exe`;

  it("prefers the per-user Windows install, then the absolute folders on PATH", () => {
    const env = { LOCALAPPDATA: LOCAL, PATH: `.;tools;C:\\Tools;D:\\bin` };
    const find = (...files: string[]) => findAgy({ env, platform: "win32", isFile: having(...files) });
    expect(find(installed, "C:\\Tools\\agy.exe")).toBe(installed);
    expect(find("D:\\bin\\agy.exe")).toBe("D:\\bin\\agy.exe");
    // A shim cannot be started without a shell, and a relative folder is never searched.
    expect(find("C:\\Tools\\agy.cmd", "tools\\agy.exe", "agy.exe", ".\\agy.exe")).toBeNull();
    // Windows spells the variable Path in a plain copy of the environment.
    expect(findAgy({ env: { Path: "C:\\Tools" }, platform: "win32", isFile: having("C:\\Tools\\agy.exe") })).toBe("C:\\Tools\\agy.exe");
  });

  it("takes AGY_BIN only as an absolute path, in the platform's own spelling, and never falls back from it", () => {
    const find = (AGY_BIN: string, platform: string, file: string) =>
      findAgy({ env: { AGY_BIN, LOCALAPPDATA: LOCAL, PATH: "/usr/bin" }, platform, isFile: having(file, installed, "/usr/bin/agy") });
    expect(find("E:\\apps\\agy.exe", "win32", "E:\\apps\\agy.exe")).toBe("E:\\apps\\agy.exe");
    expect(find("apps\\agy.exe", "win32", "apps\\agy.exe")).toBeNull();
    expect(find("/opt/agy", "linux", "/opt/agy")).toBe("/opt/agy");
    expect(find("C:\\agy.exe", "linux", "C:\\agy.exe")).toBeNull();
    expect(find("/opt/missing", "linux", "/opt/agy")).toBeNull();
  });
});

describe("buildReport", () => {
  it("sends both pools with their windows, and drops a window with an impossible reset", () => {
    const now = Date.now();
    const outcome = judgeAgyRun(good());
    const report = buildReport(outcome, now - 1000, now);
    expect(report).toMatchObject({ v: 1, sentAt: now });
    expect(report.problem).toBeUndefined();
    expect(report.readings.map((r) => [r.source, r.windows.hour?.used, r.windows.week?.used])).toEqual([["antigravity", 25, 6], ["antigravity-3p", 50, 0]]);
    if (!("usage" in outcome)) throw new Error("expected usage");
    outcome.usage.gemini.week!.resetAt = now + 30 * 24 * HOUR;
    outcome.usage.partner = {};
    expect(buildReport(outcome, now, now).readings).toMatchObject([{ source: "antigravity", windows: { hour: { used: 25, code: "5H" } } }]);
    expect(buildReport(outcome, now, now).readings[0].windows.week).toBeUndefined();
  });

  it("reports a problem as its code alone", () => {
    expect(buildReport({ problem: "signed_out" }, 1, 2)).toEqual({ v: 1, sentAt: 2, readings: [], problem: "signed_out" });
    expect(buildReport({ usage: { gemini: {}, partner: {} } }, 1, 2).problem).toBe("no_limits");
  });
});

describe("the pause on disk", () => {
  let dir: string;
  let holdFile: string;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "reporter-hold-"));
    holdFile = path.join(dir, "agy-hold.json");
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));
  const exists = () => stat(holdFile).then(() => true, () => false);

  it("is in place while agy runs and gone after a clean run", async () => {
    let during = false;
    const run = async () => {
      during = await exists();
      return good();
    };
    expect(await checkAgy({ bin: "/abs/agy", holdFile, run })).toHaveProperty("usage");
    expect(during).toBe(true);
    expect(await exists()).toBe(false);
  });

  it("stops later runs after any outcome that could have cost something", async () => {
    const bad: [string, AgyRun | Error][] = [
      ["spent", ran(JSON.stringify(envelope({ num_turns: 1 })))],
      ["spent", ran(JSON.stringify(envelope({ usage: { ...ZERO, total_tokens: 3 } })))],
      ["unfamiliar", ran(JSON.stringify(envelope({ usage: undefined })))],
      ["timeout", { ...good(), timedOut: true, code: null }],
      ["exited", { ...good(), code: 1 }],
      ["no_json", ran("hello")],
      ["overflow", { ...good(), overflow: true }],
      ["failed", new Error("boom")],
    ];
    for (const [problem, result] of bad) {
      let runs = 0;
      const run = async () => {
        runs += 1;
        if (result instanceof Error) throw result;
        return result;
      };
      expect(await checkAgy({ bin: "/abs/agy", holdFile, run }), problem).toEqual({ problem });
      expect(await checkAgy({ bin: "/abs/agy", holdFile, run }), problem).toEqual({ problem });
      expect(runs, problem).toBe(1);
      await rm(holdFile);
    }
  });

  it("does not pause when nothing was launched or the run was free", async () => {
    const run = async () => {
      throw new AgyNotStarted("cwd");
    };
    expect(await checkAgy({ bin: null, holdFile, run })).toEqual({ problem: "not_installed" });
    expect(await checkAgy({ bin: "/abs/agy", holdFile, run })).toEqual({ problem: "scratch" });
    const changed = async () => ran(JSON.stringify(envelope({ command: { name: "usage", data: {} } })));
    expect(await checkAgy({ bin: "/abs/agy", holdFile, run: changed })).toEqual({ problem: "unsupported" });
    expect(await exists()).toBe(false);
  });

  it("keeps a second run out while one is going, and pauses after one that was cut off", async () => {
    const now = Date.now();
    expect(takeHold(holdFile, now)).toBe("taken");
    expect(takeHold(holdFile, now + 5_000)).toBe("busy");
    expect(takeHold(holdFile, now + 61_000)).toBe("unfinished");
    // The process that held it is gone: no need to wait for the minute to pass.
    await writeFile(holdFile, JSON.stringify({ pid: 2 ** 30, at: now }));
    expect(takeHold(holdFile, now)).toBe("unfinished");
    // Damaged but new: another run may be writing it right now.
    await writeFile(holdFile, "");
    expect(takeHold(holdFile, Date.now())).toBe("busy");
    expect(takeHold(holdFile, Date.now() + 61_000)).toBe("unfinished");
  });

  it("refuses to launch when the pause could not be saved", async () => {
    const blocked = path.join(dir, "file");
    await writeFile(blocked, "");
    let runs = 0;
    const run = async () => {
      runs += 1;
      return good();
    };
    await expect(checkAgy({ bin: "/abs/agy", holdFile: path.join(blocked, "agy-hold.json"), run })).rejects.toThrow(/agy was not run/);
    expect(runs).toBe(0);
  });
});

describe("commands to paste", () => {
  it("quotes paths with spaces, quotes and percent signs for each scheduler, and holds no token", () => {
    const win = installCommands({ platform: "win32", node: "C:\\Program Files\\nodejs\\node.exe", script: "C:\\Users\\O'Neil\\reporter.mjs", every: 5 });
    expect(win).toContain(`-Argument '--headless "C:\\Program Files\\nodejs\\node.exe" "C:\\Users\\O''Neil\\reporter.mjs" --once'`);
    expect(win).toContain("New-TimeSpan -Minutes 5");
    const mac = installCommands({ platform: "darwin", node: "/opt/n & m/node", script: "/Users/w/reporter.mjs", every: 7 });
    expect(mac).toContain("<string>/opt/n &amp; m/node</string>");
    expect(mac).toContain("<integer>420</integer>");
    const linux = installCommands({ platform: "linux", node: "/usr/bin/node", script: '/home/w/100% "$x"/reporter.mjs', every: 5 });
    expect(linux).toContain(`ExecStart="/usr/bin/node" "/home/w/100%% \\"$$x\\"/reporter.mjs" --once`);
    expect(linux).toContain("OnUnitActiveSec=5min");
    expect([win, mac, linux].join()).not.toMatch(/umr_/);
  });

  it("puts only a parsed origin into the setup command", () => {
    expect(reporterServer("http://192.168.1.80:43127/config#feeds")).toBe("http://192.168.1.80:43127");
    expect(reporterServer(" https://box.example.ts.net ")).toBe("https://box.example.ts.net");
    for (const bad of ["", "192.168.1.80", "ftp://x", "http://user:pw@host", "javascript:alert(1)", 'http://a"b', "http://a$(id)", "http://a`id`"]) expect(reporterServer(bad), bad).toBeNull();
    for (const os of ["windows", "macos", "linux"] as const) {
      const { setup, schedule } = reporterCommands(os, "http://10.0.0.2:43127", TOKEN);
      expect(setup).toContain('"http://10.0.0.2:43127/reporter.mjs"');
      expect(setup).toContain(TOKEN);
      // In the environment, not on the command line, where other users could read it.
      expect(setup).not.toMatch(/--token/);
      expect(schedule).not.toContain(TOKEN);
    }
    expect([isLoopback("http://localhost:1"), isLoopback("http://127.0.0.1"), isLoopback("http://[::1]:3"), isLoopback("http://10.0.0.2")]).toEqual([true, true, true, false]);
  });

  it("keeps its files in the platform's own place", () => {
    expect(configDir({ APPDATA: "C:\\Users\\w\\AppData\\Roaming" }, "win32", "C:\\Users\\w")).toBe("C:\\Users\\w\\AppData\\Roaming\\usage-reporter");
    expect(configDir({}, "win32", "C:\\Users\\w")).toBe("C:\\Users\\w\\AppData\\Roaming\\usage-reporter");
    expect(configDir({}, "darwin", "/Users/w")).toBe("/Users/w/.config/usage-reporter");
    expect(configDir({ XDG_CONFIG_HOME: "/x" }, "linux", "/home/w")).toBe("/x/usage-reporter");
  });
});

// The fake agy is a script with a shebang, which Windows cannot start directly.
describe.skipIf(process.platform === "win32")("reporter.mjs as a program, with a fake agy", () => {
  let dir: string;
  let bin: string;
  let server: Server;
  let url: string;
  let received: { headers: Record<string, unknown>; body: Record<string, unknown> }[];
  let answer: { status: number; body: unknown; headers?: Record<string, string> };

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "reporter-cli-"));
    bin = path.join(dir, "bin", "agy");
    await mkdir(path.dirname(bin));
    await mkdir(path.join(dir, "tmp"));
    received = [];
    answer = { status: 200, body: { ok: true, ignored: [] } };
    server = createServer((req, res) => {
      let text = "";
      req.on("data", (chunk) => (text += chunk));
      req.on("end", () => {
        received.push({ headers: req.headers, body: JSON.parse(text) });
        res.writeHead(answer.status, { "content-type": "application/json", connection: "close", ...answer.headers });
        res.end(JSON.stringify(answer.body));
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterEach(async () => {
    await new Promise((resolve) => server.close(resolve));
    await rm(dir, { recursive: true, force: true });
  });

  /** Records how it was started, then prints `out`. */
  const fakeAgy = async (out: string, code = 0) => {
    await writeFile(bin, `#!${process.execPath}
const fs = require("node:fs");
fs.appendFileSync(${JSON.stringify(path.join(dir, "runs"))}, JSON.stringify({ args: process.argv.slice(2), cwd: fs.readdirSync("."), env: process.env, stdin: fs.readFileSync(0, "utf8") }) + "\\n");
process.stdout.write(${JSON.stringify(out)});
process.stderr.write("account someone@example.com");
process.exitCode = ${code};
`);
    await chmod(bin, 0o755);
  };
  const runs = async () =>
    (await readFile(path.join(dir, "runs"), "utf8").catch(() => "")).split("\n").filter(Boolean).map((line) => JSON.parse(line));

  const reporter = (args: string[], env: Record<string, string> = {}) =>
    new Promise<{ code: number | null; out: string }>((resolve) => {
      const child = spawn(process.execPath, [SCRIPT, ...args], {
        env: { PATH: path.dirname(bin), HOME: dir, TMPDIR: path.join(dir, "tmp"), USAGE_REPORTER_HOME: path.join(dir, "conf"), ...env } as unknown as NodeJS.ProcessEnv,
        stdio: ["ignore", "pipe", "pipe"],
      });
      let out = "";
      child.stdout.on("data", (chunk) => (out += chunk));
      child.stderr.on("data", (chunk) => (out += chunk));
      child.on("close", (code) => resolve({ code, out }));
    });

  it("saves privately, sends a zero-cost reading, and needs no token after that", async () => {
    await fakeAgy(JSON.stringify(envelope()));
    const first = await reporter(["--server", `${url}/config`, "--save", "--once"], { USAGE_REPORTER_TOKEN: TOKEN, GEMINI_API_KEY: "secret" });
    expect(first).toMatchObject({ code: 0, out: expect.stringMatching(/Sent\. Gemini: 5-hour 25%, week 6%/) });
    expect(first.out).not.toContain(TOKEN);
    expect(received[0].headers["x-reporter-token"]).toBe(TOKEN);
    expect(received[0].body).toMatchObject({ v: 1, readings: [{ source: "antigravity" }, { source: "antigravity-3p" }] });

    const [run] = await runs();
    expect(run).toMatchObject({ args: ["-p", "/usage", "--output-format", "json"], cwd: [], stdin: "" });
    expect(Object.keys(run.env)).not.toContain("GEMINI_API_KEY");
    expect(JSON.stringify(run.env)).not.toContain(TOKEN);

    const config = path.join(dir, "conf", "config.json");
    expect((await stat(config)).mode & 0o777).toBe(0o600);
    expect(JSON.parse(await readFile(config, "utf8"))).toEqual({ server: url, token: TOKEN, agy: bin });
    // A scheduler's short PATH: the saved place of agy is used.
    expect((await reporter([], { PATH: "" })).code).toBe(0);
    expect(received).toHaveLength(2);

    await chmod(config, 0o644);
    expect(await reporter(["--once"])).toMatchObject({ code: 2, out: expect.stringMatching(/Other users can read/) });
    expect(received).toHaveLength(2);
  });

  it("runs a misbehaving agy once, tells the server each time, and resumes only when asked", async () => {
    const env = { USAGE_REPORTER_TOKEN: TOKEN, USAGE_REPORTER_SERVER: url };
    await fakeAgy(JSON.stringify(envelope({ num_turns: 1 })));
    const first = await reporter(["--once"], env);
    expect(first).toMatchObject({ code: 1, out: expect.stringMatching(/spent a model turn[\s\S]*--resume/) });
    expect(first.out).not.toContain("someone@example.com");
    await reporter(["--once"], env);
    expect(await runs()).toHaveLength(1);
    expect(received.map((r) => r.body.problem)).toEqual(["spent", "spent"]);
    expect(received[0].body.readings).toEqual([]);

    await fakeAgy(JSON.stringify(envelope()));
    expect((await reporter(["--resume"], env)).code).toBe(0);
    expect(await runs()).toHaveLength(2);
    expect(received[2].body.problem).toBeUndefined();
  });

  it("shows but does not send on a dry run", async () => {
    await fakeAgy(JSON.stringify(envelope()));
    const dry = await reporter(["--dry-run"]);
    expect(dry).toMatchObject({ code: 0, out: expect.stringMatching(/Nothing was sent[\s\S]*"antigravity-3p"/) });
    expect(received).toHaveLength(0);
  });

  it("reports a missing agy without launching anything", async () => {
    const result = await reporter(["--once"], { USAGE_REPORTER_TOKEN: TOKEN, USAGE_REPORTER_SERVER: url });
    expect(result).toMatchObject({ code: 1, out: expect.stringMatching(/agy is not installed/) });
    expect(received[0].body.problem).toBe("not_installed");
  });

  it("explains a refusal, and follows no redirect with the token", async () => {
    await fakeAgy(JSON.stringify(envelope()));
    const env = { USAGE_REPORTER_TOKEN: TOKEN, USAGE_REPORTER_SERVER: url };
    answer = { status: 401, body: { error: "no" } };
    expect(await reporter(["--once"], env)).toMatchObject({ code: 3, out: expect.stringMatching(/revoked/) });
    answer = { status: 409, body: { error: "x", code: "clock", serverTime: Date.now() + 30 * 60_000 } };
    expect((await reporter(["--once"], env)).out).toMatch(/clock is 30 minutes behind/);
    answer = { status: 307, body: {}, headers: { location: `${url}/elsewhere` } };
    expect((await reporter(["--once"], env)).out).toMatch(/another address/);
    expect(received).toHaveLength(3);
  });

  it("rejects bad options without repeating them", async () => {
    const wrong = await reporter(["--server", url, "--token", "umr_mistyped-secret"]);
    expect(wrong.code).toBe(2);
    expect(wrong.out).not.toContain("mistyped-secret");
    expect((await reporter(["stray-secret"])).out).not.toContain("stray-secret");
    expect(await reporter(["--every", "0", "--server", url])).toMatchObject({ code: 2 });
    expect(await reporter(["--install"])).toMatchObject({ code: 2, out: expect.stringMatching(/--save first/) });
    expect(await runs()).toEqual([]);
  });

  it("prints a schedule without running it", async () => {
    await reporter(["--server", url, "--save"], { USAGE_REPORTER_TOKEN: TOKEN });
    const install = await reporter(["--install", "--every", "7"]);
    expect(install.code).toBe(0);
    expect(install.out).toContain(SCRIPT);
    expect(install.out).not.toContain(TOKEN);
    expect(await runs()).toEqual([]);
    expect(received).toHaveLength(0);
  });
});

describe("problem texts", () => {
  it("each say what happened and what to do", () => {
    for (const [code, { title, next }] of Object.entries(PROBLEMS)) {
      expect(title, code).not.toMatch(/\.$/);
      expect(next, code).toMatch(/\.$/);
    }
  });
});
