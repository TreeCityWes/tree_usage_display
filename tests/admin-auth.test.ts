import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const SETUP_URL = "http://localhost/api/auth/setup";
const LOGIN_URL = "http://localhost/api/auth/login";
const STATUS_URL = "http://localhost/api/auth/status";

describe("admin auth", () => {
  let storeDir: string;
  const original = { quota: process.env.QUOTA_TOKEN, device: process.env.DEVICE_TOKEN };

  beforeEach(async () => {
    storeDir = await mkdtemp(path.join(os.tmpdir(), "admin-auth-test-"));
    process.env.STORE_DIR = storeDir;
    delete process.env.QUOTA_TOKEN;
    delete process.env.DEVICE_TOKEN;
    delete process.env.TRUST_PROXY;
    vi.resetModules(); // fresh session + rate-limit maps per test
  });

  afterEach(async () => {
    vi.useRealTimers();
    delete process.env.STORE_DIR;
    delete process.env.TRUST_PROXY;
    for (const [env, value] of [
      ["QUOTA_TOKEN", original.quota],
      ["DEVICE_TOKEN", original.device],
    ] as const) {
      if (value === undefined) delete process.env[env];
      else process.env[env] = value;
    }
    await rm(storeDir, { recursive: true, force: true });
  });

  const importSetup = () => import("../src/app/api/auth/setup/route");
  const importLogin = () => import("../src/app/api/auth/login/route");
  const importLogout = () => import("../src/app/api/auth/logout/route");
  const importStatus = () => import("../src/app/api/auth/status/route");
  const importLib = () => import("../src/lib/admin-auth");

  function jsonPost(url: string, body: unknown, headers: Record<string, string> = {}) {
    return new Request(url, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    });
  }

  /** The session id out of a Set-Cookie header, as a Cookie header value. */
  function cookieOf(res: Response): string {
    const header = res.headers.get("set-cookie") ?? "";
    const match = /monitor_session=([^;]+)/.exec(header);
    expect(match, "response should set a session cookie").not.toBeNull();
    return `monitor_session=${match![1]}`;
  }

  /** The one-time setup code the server prints to its terminal on first run. */
  const setupCode = async () => (await importLib()).setupCode();

  async function claimPassword(password = "hunter2hunter2"): Promise<string> {
    const { POST } = await importSetup();
    const res = await POST(jsonPost(SETUP_URL, { password, code: await setupCode() }));
    expect(res.status).toBe(200);
    return cookieOf(res);
  }

  it("first-run setup claims a password, logs the claimant in, then closes", async () => {
    const { GET: status } = await importStatus();
    const before = (await (await status(new Request(STATUS_URL))).json()) as {
      setup: boolean;
      authed: boolean;
    };
    expect(before).toEqual({ setup: false, authed: false });

    const cookie = await claimPassword();

    const after = (await (
      await status(new Request(STATUS_URL, { headers: { cookie } }))
    ).json()) as { setup: boolean; authed: boolean };
    expect(after).toEqual({ setup: true, authed: true });

    // TOFU: exactly one claim. A second attempt is refused even with the right shape.
    const { POST } = await importSetup();
    expect(
      (await POST(jsonPost(SETUP_URL, { password: "another-pass", code: await setupCode() }))).status,
    ).toBe(403);
  });

  it("setup rejects short or missing passwords", async () => {
    const { POST } = await importSetup();
    const code = await setupCode();
    expect((await POST(jsonPost(SETUP_URL, { password: "short", code }))).status).toBe(400);
    expect((await POST(jsonPost(SETUP_URL, { code }))).status).toBe(400);
    expect((await POST(jsonPost(SETUP_URL, { password: 12345678, code }))).status).toBe(400);
  });

  it("login exchanges the right password for a session; wrong password is 401", async () => {
    await claimPassword("correct-horse-battery");
    const { POST: login } = await importLogin();

    expect((await login(jsonPost(LOGIN_URL, { password: "wrong-password" }))).status).toBe(401);

    const ok = await login(jsonPost(LOGIN_URL, { password: "correct-horse-battery" }));
    expect(ok.status).toBe(200);
    const cookie = cookieOf(ok);
    expect(ok.headers.get("set-cookie")).toContain("HttpOnly");
    expect(ok.headers.get("set-cookie")).toContain("SameSite=Strict");
    expect(ok.headers.get("set-cookie")).not.toContain("Secure");

    const { GET: status } = await importStatus();
    const body = (await (
      await status(new Request(STATUS_URL, { headers: { cookie } }))
    ).json()) as { authed: boolean };
    expect(body.authed).toBe(true);
  });

  it("login rejects an oversize password with 400 before verifying", async () => {
    await claimPassword();
    const { POST: login } = await importLogin();
    const { PASSWORD_MAX } = await importLib();
    const res = await login(jsonPost(LOGIN_URL, { password: "x".repeat(PASSWORD_MAX + 1) }));
    expect(res.status).toBe(400);
  });

  it("marks the cookie Secure when the request URL is https", async () => {
    const { POST } = await importSetup();
    const res = await POST(
      jsonPost("https://localhost/api/auth/setup", {
        password: "hunter2hunter2",
        code: await setupCode(),
      }),
    );
    expect(res.headers.get("set-cookie")).toContain("; Secure");
  });

  it("ignores forged x-forwarded-proto unless TRUST_PROXY is set", async () => {
    const { POST } = await importSetup();
    const forged = await POST(
      jsonPost(
        SETUP_URL,
        { password: "hunter2hunter2", code: await setupCode() },
        { "x-forwarded-proto": "https" },
      ),
    );
    expect(forged.headers.get("set-cookie")).not.toContain("Secure");
  });

  it("trusts x-forwarded-proto for Secure cookies when TRUST_PROXY is set", async () => {
    process.env.TRUST_PROXY = "1";
    const { POST } = await importSetup();
    const res = await POST(
      jsonPost(
        SETUP_URL,
        { password: "hunter2hunter2", code: await setupCode() },
        { "x-forwarded-proto": "https" },
      ),
    );
    expect(res.headers.get("set-cookie")).toContain("; Secure");
  });

  it("login before setup answers 403 setupRequired", async () => {
    const { POST: login } = await importLogin();
    const res = await login(jsonPost(LOGIN_URL, { password: "whatever-pass" }));
    expect(res.status).toBe(403);
    expect(((await res.json()) as { setupRequired?: boolean }).setupRequired).toBe(true);
  });

  it("logout kills the session server-side and clears the cookie", async () => {
    const cookie = await claimPassword();
    const { POST: logout } = await importLogout();
    const res = await logout(new Request("http://localhost/api/auth/logout", {
      method: "POST",
      headers: { cookie },
    }));
    expect(res.status).toBe(200);
    expect(res.headers.get("set-cookie")).toContain("Max-Age=0");

    const { GET: status } = await importStatus();
    const body = (await (
      await status(new Request(STATUS_URL, { headers: { cookie } }))
    ).json()) as { authed: boolean };
    // The old cookie value is dead even if the browser kept it.
    expect(body.authed).toBe(false);
  });

  it("ignores x-forwarded-for unless TRUST_PROXY declares a reverse proxy", async () => {
    delete process.env.TRUST_PROXY;
    await claimPassword();
    const { POST: login } = await importLogin();
    const from = (ip: string) => ({ "x-forwarded-for": ip });

    // Forged per-request XFF values must all land in the same bucket.
    for (let i = 0; i < 6; i += 1) {
      await login(jsonPost(LOGIN_URL, { password: "wrong-password" }, from(`10.7.7.${i}`)));
    }
    const blocked = await login(jsonPost(LOGIN_URL, { password: "hunter2hunter2" }, from("10.7.7.99")));
    expect(blocked.status).toBe(429);
  });

  it("locks an IP out after 5 free failures with doubling delays", async () => {
    vi.useFakeTimers({ now: Date.now() });
    process.env.TRUST_PROXY = "1";
    await claimPassword();
    const { POST: login } = await importLogin();
    const from = (ip: string) => ({ "x-forwarded-for": ip });

    for (let i = 0; i < 5; i += 1) {
      expect((await login(jsonPost(LOGIN_URL, { password: "wrong-password" }, from("10.0.0.9")))).status).toBe(401);
    }
    // 6th failure records and the 7th attempt is refused before checking anything.
    expect((await login(jsonPost(LOGIN_URL, { password: "wrong-password" }, from("10.0.0.9")))).status).toBe(401);
    const blocked = await login(jsonPost(LOGIN_URL, { password: "hunter2hunter2" }, from("10.0.0.9")));
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get("retry-after")).toBeTruthy();

    // A different IP is not affected.
    expect((await login(jsonPost(LOGIN_URL, { password: "hunter2hunter2" }, from("10.0.0.7")))).status).toBe(200);

    // After the 30s lockout expires the right password clears the slate.
    vi.advanceTimersByTime(31_000);
    expect((await login(jsonPost(LOGIN_URL, { password: "hunter2hunter2" }, from("10.0.0.9")))).status).toBe(200);
  });

  it("sessions expire after 7 idle days", async () => {
    vi.useFakeTimers({ now: Date.now() });
    const cookie = await claimPassword();
    const { GET: status } = await importStatus();
    const authed = async () =>
      ((await (await status(new Request(STATUS_URL, { headers: { cookie } }))).json()) as {
        authed: boolean;
      }).authed;

    vi.advanceTimersByTime(6 * 24 * 60 * 60 * 1000);
    expect(await authed()).toBe(true); // …and this hit slides the expiry
    vi.advanceTimersByTime(6 * 24 * 60 * 60 * 1000);
    expect(await authed()).toBe(true);
    vi.advanceTimersByTime(8 * 24 * 60 * 60 * 1000);
    expect(await authed()).toBe(false);
  });

  it("claimPassword single-flights: exactly one of two concurrent claims wins", async () => {
    const { claimPassword: claim, verifyPassword } = await importLib();
    const [a, b] = await Promise.all([claim("first-password-1"), claim("second-password-2")]);
    expect([a, b].filter(Boolean)).toHaveLength(1);
    // Whichever won is the password that verifies; the loser's does not.
    const winner = a ? "first-password-1" : "second-password-2";
    const loser = a ? "second-password-2" : "first-password-1";
    expect(await verifyPassword(winner)).toBe(true);
    expect(await verifyPassword(loser)).toBe(false);
  });

  it("still verifies records hashed under the old scrypt N=16384", async () => {
    const { scryptSync, randomBytes } = await import("node:crypto");
    const { writeFile } = await import("node:fs/promises");
    const oldParams = { N: 16384, r: 8, p: 1, keylen: 64 };
    const salt = randomBytes(16);
    const hash = scryptSync("legacy-password-9", salt, oldParams.keylen, oldParams);
    await writeFile(
      path.join(storeDir, "auth.json"),
      JSON.stringify({
        version: 1,
        scrypt: oldParams,
        salt: salt.toString("hex"),
        hash: hash.toString("hex"),
        createdAt: Date.now(),
      }),
    );
    const { verifyPassword } = await importLib();
    expect(await verifyPassword("legacy-password-9")).toBe(true);
    expect(await verifyPassword("wrong-password-99")).toBe(false);
  });

  it("setup needs the server's one-time code; a wrong or missing code is 401", async () => {
    const { POST } = await importSetup();
    const missing = await POST(jsonPost(SETUP_URL, { password: "hunter2hunter2" }));
    expect(missing.status).toBe(401);
    expect(((await missing.json()) as { setupCode?: boolean }).setupCode).toBe(true);
    expect(
      (await POST(jsonPost(SETUP_URL, { password: "hunter2hunter2", code: "AAAA-AAAA" }))).status,
    ).toBe(401);

    // Case and the dash are forgiven, so a hand-typed code still works.
    const typed = (await setupCode()).toLowerCase().replace("-", " ");
    expect((await POST(jsonPost(SETUP_URL, { password: "hunter2hunter2", code: typed }))).status).toBe(200);
  });

  it("wrong setup codes share the login lockout, so the code cannot be brute-forced", async () => {
    const { POST } = await importSetup();
    const statuses: number[] = [];
    for (let i = 0; i < 7; i += 1) {
      statuses.push((await POST(jsonPost(SETUP_URL, { password: "hunter2hunter2", code: "WRONG-CODE" }))).status);
    }
    expect(statuses).toContain(429);
    // Even the right code is refused while the bucket is locked.
    const right = await POST(jsonPost(SETUP_URL, { password: "hunter2hunter2", code: await setupCode() }));
    expect(right.status).toBe(429);
  });

  it("a parallel burst of wrong passwords cannot get past the lockout", async () => {
    await claimPassword();
    const { POST: login } = await importLogin();
    // All requests start before any scrypt finishes; each is charged up front.
    const results = await Promise.all(
      Array.from({ length: 20 }, () => login(jsonPost(LOGIN_URL, { password: "wrong-password" }))),
    );
    const checked = results.filter((res) => res.status === 401).length;
    expect(checked).toBeLessThanOrEqual(6);
    expect(results.filter((res) => res.status === 429).length).toBeGreaterThanOrEqual(14);
  });

  it("a damaged auth.json keeps setup closed and says how to recover", async () => {
    const { writeFile } = await import("node:fs/promises");
    await writeFile(path.join(storeDir, "auth.json"), "{ not json");

    const { GET: status } = await importStatus();
    const res = await status(new Request(STATUS_URL));
    expect(res.status).toBe(500);
    expect(((await res.json()) as { error: string }).error).toContain("auth.json");

    // Setup must not reopen: that would let anyone on the LAN claim the monitor.
    const { POST } = await importSetup();
    const claim = await POST(jsonPost(SETUP_URL, { password: "hunter2hunter2", code: await setupCode() }));
    expect(claim.status).toBe(500);

    const { POST: login } = await importLogin();
    expect((await login(jsonPost(LOGIN_URL, { password: "hunter2hunter2" }))).status).toBe(500);

    const { adminGuard } = await importLib();
    expect((await adminGuard(new Request("http://localhost/api/config", { method: "PATCH" })))?.status).toBe(500);
  });

  describe("stay signed in", () => {
    const login = async (body: unknown, headers: Record<string, string> = {}) =>
      (await importLogin()).POST(jsonPost(LOGIN_URL, body, headers));
    const status = async (cookie: string) =>
      (await importStatus()).GET(new Request(STATUS_URL, { headers: { cookie } }));

    it("remember: false gives a cookie without Max-Age or Expires, still HttpOnly and SameSite", async () => {
      await claimPassword();
      const res = await login({ password: "hunter2hunter2", remember: false });
      expect(res.status).toBe(200);
      const header = res.headers.get("set-cookie")!;
      expect(header).not.toMatch(/max-age|expires/i);
      expect(header).toContain("HttpOnly");
      expect(header).toContain("SameSite=Strict");
      expect(((await (await status(cookieOf(res))).json()) as { authed: boolean }).authed).toBe(true);
    });

    it("remember: true, or leaving it out as older clients do, lasts 7 days", async () => {
      await claimPassword();
      for (const body of [{ password: "hunter2hunter2" }, { password: "hunter2hunter2", remember: true }]) {
        expect((await login(body)).headers.get("set-cookie")).toContain("Max-Age=604800");
      }
    });

    it("refuses a remember that is not a boolean", async () => {
      await claimPassword();
      const res = await login({ password: "hunter2hunter2", remember: "no" });
      expect(res.status).toBe(400);
      expect(res.headers.get("set-cookie")).toBeNull();
    });

    it("status renews a persistent cookie, and never makes a browser-session one persistent", async () => {
      await claimPassword();
      const kept = cookieOf(await login({ password: "hunter2hunter2", remember: true }));
      const renewed = (await status(kept)).headers.get("set-cookie");
      expect(renewed).toContain(`${kept};`);
      expect(renewed).toContain("Max-Age=604800");
      expect(renewed).toContain("HttpOnly");
      expect(renewed).toContain("SameSite=Strict");

      const brief = cookieOf(await login({ password: "hunter2hunter2", remember: false }));
      expect((await status(brief)).headers.get("set-cookie")).toBeNull();
      expect((await status("monitor_session=made-up")).headers.get("set-cookie")).toBeNull();
    });
  });

  describe("setup code check", () => {
    const check = async (code: unknown) =>
      (await importSetup()).POST(jsonPost(SETUP_URL, { code, checkOnly: true }));

    it("accepts the right code without setting a password or signing anyone in", async () => {
      const res = await check((await setupCode()).toLowerCase());
      expect(res.status).toBe(200);
      expect(res.headers.get("set-cookie")).toBeNull();
      expect(await (await importLib()).hasPassword()).toBe(false);
    });

    it("counts wrong codes against the lockout and closes once a password exists", async () => {
      for (let i = 0; i < 6; i += 1) expect((await check("AAAA-AAAA")).status).toBe(401);
      const locked = await check(await setupCode());
      expect(locked.status).toBe(429);
      expect(((await locked.json()) as { retryAfterSeconds: number }).retryAfterSeconds).toBeGreaterThan(0);

      const lib = await importLib();
      lib.clearLoginFailures("local");
      await claimPassword();
      expect((await check(await setupCode())).status).toBe(403);
    });
  });

  describe("change password", () => {
    const PASSWORD_URL = "http://localhost/api/auth/password";
    const change = async (body: unknown, headers: Record<string, string> = {}) =>
      (await import("../src/app/api/auth/password/route")).POST(jsonPost(PASSWORD_URL, body, headers));
    const authed = async (cookie: string) =>
      ((await (await (await importStatus()).GET(new Request(STATUS_URL, { headers: { cookie } }))).json()) as {
        authed: boolean;
      }).authed;
    const right = { current: "hunter2hunter2", next: "a-better-password" };

    it("needs a signed-in browser: no session, and QUOTA_TOKEN alone, are 401", async () => {
      await claimPassword();
      expect((await change(right)).status).toBe(401);
      process.env.QUOTA_TOKEN = "machine-secret";
      expect((await change(right, { "x-quota-token": "machine-secret" })).status).toBe(401);
      expect(await (await importLib()).verifyPassword("hunter2hunter2")).toBe(true);
    });

    it("changes it, ends every other session and gives this browser a new one", async () => {
      const other = await claimPassword();
      const { POST: login } = await importLogin();
      const mine = cookieOf(await login(jsonPost(LOGIN_URL, { password: "hunter2hunter2", remember: false })));

      const res = await change(right, { cookie: mine });
      expect(res.status).toBe(200);
      const fresh = cookieOf(res);
      expect(fresh).not.toBe(mine);
      // It keeps the choice made at sign-in.
      expect(res.headers.get("set-cookie")).not.toContain("Max-Age");
      expect(await authed(fresh)).toBe(true);
      expect(await authed(mine)).toBe(false);
      expect(await authed(other)).toBe(false);

      expect((await login(jsonPost(LOGIN_URL, { password: "hunter2hunter2" }))).status).toBe(401);
      expect((await login(jsonPost(LOGIN_URL, { password: "a-better-password" }))).status).toBe(200);
    });

    it("a wrong current password is 403, changes nothing and shares the sign-in lockout", async () => {
      const cookie = await claimPassword();
      for (let i = 0; i < 6; i += 1) {
        const res = await change({ ...right, current: "wrong-password" }, { cookie });
        expect(res.status).toBe(403);
        expect(res.headers.get("set-cookie")).toBeNull();
      }
      expect((await change(right, { cookie })).status).toBe(429);
      const { POST: login } = await importLogin();
      expect((await login(jsonPost(LOGIN_URL, { password: "hunter2hunter2" }))).status).toBe(429);
      expect(await authed(cookie)).toBe(true);
    });

    it("a parallel burst of wrong guesses cannot get past the lockout", async () => {
      const cookie = await claimPassword();
      const results = await Promise.all(
        Array.from({ length: 20 }, () => change({ ...right, current: "wrong-password" }, { cookie })),
      );
      expect(results.filter((res) => res.status === 403).length).toBeLessThanOrEqual(6);
    });

    it("rejects malformed bodies without spending attempts", async () => {
      const cookie = await claimPassword();
      const { PASSWORD_MAX } = await importLib();
      for (const body of [
        null,
        {},
        { current: "hunter2hunter2" },
        { current: 12345678, next: "a-better-password" },
        { current: "x".repeat(PASSWORD_MAX + 1), next: "a-better-password" },
        { current: "hunter2hunter2", next: "short" },
        { current: "hunter2hunter2", next: "x".repeat(PASSWORD_MAX + 1) },
        { current: "hunter2hunter2", next: "hunter2hunter2" },
      ]) {
        expect((await change(body, { cookie })).status).toBe(400);
      }
      expect((await change(right, { cookie })).status).toBe(200);
    });

    it("two changes at once with the same current password: only one wins", async () => {
      const cookie = await claimPassword();
      const results = await Promise.all([
        change({ current: "hunter2hunter2", next: "first-password-1" }, { cookie }),
        change({ current: "hunter2hunter2", next: "second-password-2" }, { cookie }),
      ]);
      expect(results.map((res) => res.status).sort()).toEqual([200, 403]);
    });

    it("a sign-in with the old password that was in flight gets no session", async () => {
      const cookie = await claimPassword();
      const { POST: login } = await importLogin();
      const { destroyAllSessions } = await importLib();
      const pending = login(jsonPost(LOGIN_URL, { password: "hunter2hunter2" }));
      destroyAllSessions();
      const res = await pending;
      expect(res.status).toBe(401);
      expect(res.headers.get("set-cookie")).toBeNull();
      expect(await authed(cookie)).toBe(false);
    });
  });

  describe("sign out everywhere", () => {
    const all = async (headers: Record<string, string> = {}) =>
      (await import("../src/app/api/auth/logout-all/route")).POST(
        jsonPost("http://localhost/api/auth/logout-all", {}, headers),
      );

    it("needs a session", async () => {
      const cookie = await claimPassword();
      expect((await all()).status).toBe(401);
      const { sessionValid } = await importLib();
      expect(sessionValid(new Request(STATUS_URL, { headers: { cookie } }))).toBe(true);
    });

    it("ends every session, clears the cookie and keeps the password", async () => {
      const first = await claimPassword();
      const { POST: login } = await importLogin();
      const second = cookieOf(await login(jsonPost(LOGIN_URL, { password: "hunter2hunter2" })));
      const res = await all({ cookie: second });
      expect(res.status).toBe(200);
      expect(res.headers.get("set-cookie")).toContain("Max-Age=0");
      const { sessionValid } = await importLib();
      for (const cookie of [first, second]) {
        expect(sessionValid(new Request(STATUS_URL, { headers: { cookie } }))).toBe(false);
      }
      expect((await login(jsonPost(LOGIN_URL, { password: "hunter2hunter2" }))).status).toBe(200);
    });
  });

  describe("adminGuard", () => {
    const REQ_URL = "http://localhost/api/config";

    it("refuses mutations before setup when no machine token exists", async () => {
      const { adminGuard } = await importLib();
      const res = await adminGuard(new Request(REQ_URL, { method: "PATCH" }));
      expect(res?.status).toBe(403);
      expect(((await res!.json()) as { setupRequired?: boolean }).setupRequired).toBe(true);
    });

    it("keeps the exact QUOTA_TOKEN machine semantics", async () => {
      process.env.QUOTA_TOKEN = "machine-secret";
      const { adminGuard } = await importLib();
      expect(await adminGuard(new Request(REQ_URL))).not.toBeNull();
      expect(
        (await adminGuard(new Request(REQ_URL, { headers: { "x-quota-token": "nope" } })))?.status,
      ).toBe(401);
      expect(
        await adminGuard(new Request(REQ_URL, { headers: { "x-quota-token": "machine-secret" } })),
      ).toBeNull();
    });

    it("passes a live session and 401s a missing one once a password exists", async () => {
      const cookie = await claimPassword();
      const { adminGuard } = await importLib();
      expect(await adminGuard(new Request(REQ_URL, { headers: { cookie } }))).toBeNull();
      expect((await adminGuard(new Request(REQ_URL)))?.status).toBe(401);
    });
  });

  describe("readSessionGuard", () => {
    it("a session passes even when DEVICE_TOKEN is set; otherwise old semantics hold", async () => {
      const cookie = await claimPassword();
      process.env.DEVICE_TOKEN = "shh";
      const { readSessionGuard } = await importLib();
      const url = "http://localhost/api/snapshot";
      expect(readSessionGuard(new Request(url, { headers: { cookie } }))).toBeNull();
      expect(readSessionGuard(new Request(url))?.status).toBe(401);
      expect(readSessionGuard(new Request(url, { headers: { "x-quota-token": "shh" } }))).toBeNull();

      delete process.env.DEVICE_TOKEN;
      // Unset DEVICE_TOKEN stays open — the ESP32 depends on this default.
      expect(readSessionGuard(new Request(url))).toBeNull();
    });
  });
});
