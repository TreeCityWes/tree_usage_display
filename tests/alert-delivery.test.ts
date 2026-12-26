import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { composeTest } from "@/lib/alert-message";

const HOOK = "https://hooks.example.com/secret-path";
const TOKEN = "123456789:AAbbCCddEEffGGhhIIjjKKllMMnnOOpp";
const KEYS = ["STORE_DIR", "QUOTA_TOKEN", "WEBHOOK_URL", "WEBHOOK_URL_2", "WEBHOOK_URL_3", "TELEGRAM_BOT_TOKEN", "TELEGRAM_CHAT_ID", "TELEGRAM_THREAD_ID"];

describe("alert delivery", () => {
  let dir: string;
  let resolved: string[];
  let fetcher: ReturnType<typeof vi.fn>;
  const before = Object.fromEntries(KEYS.map((key) => [key, process.env[key]]));

  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "alert-delivery-"));
    for (const key of KEYS) delete process.env[key];
    process.env.STORE_DIR = dir;
    process.env.QUOTA_TOKEN = "machine";
    resolved = ["192.0.2.1"];
    vi.resetModules();
    vi.doMock("node:dns/promises", () => ({ lookup: async () => resolved.map((address) => ({ address, family: 4 })) }));
    fetcher = vi.fn(async () => new Response("ok", { status: 200 }));
    vi.stubGlobal("fetch", fetcher);
  });
  afterEach(async () => {
    for (const key of KEYS) {
      if (before[key] === undefined) delete process.env[key];
      else process.env[key] = before[key];
    }
    vi.unstubAllGlobals();
    vi.doUnmock("node:dns/promises");
    vi.useRealTimers();
    await rm(dir, { recursive: true, force: true });
  });

  async function deliver(url: string) {
    process.env.WEBHOOK_URL = url;
    const { destinations, send } = await import("@/lib/alert-delivery");
    return send((await destinations())[0], composeTest(Date.now()));
  }

  describe("what the server may call", () => {
    it("allows the public web, the LAN, this machine and Tailscale", async () => {
      for (const url of [HOOK, "http://192.168.1.20:2586/t", "http://10.0.0.4/x", "http://127.0.0.1:8123/x", "http://100.71.1.2/x", "http://[fd12:3456::1]/x"]) {
        expect((await deliver(url)).ok, url).toBe(true);
      }
    });

    it("refuses link-local, metadata, unspecified and multicast addresses however they are written", async () => {
      for (const url of [
        "http://169.254.169.254/latest/meta-data",
        "http://2852039166/",
        "http://0xa9.0xfe.0xa9.0xfe/",
        "http://[::ffff:169.254.169.254]/",
        "http://[fe80::1]/",
        "http://[fd00:ec2::254]/",
        "http://100.100.100.200/",
        "http://0.0.0.0/",
        "http://224.0.0.1/",
        "http://metadata.google.internal/",
        "http://metadata.google.internal./",
      ]) {
        const result = await deliver(url);
        expect(result.ok, url).toBe(false);
        expect(result.detail, url).toMatch(/does not send alerts to that address/);
      }
      expect(fetcher).not.toHaveBeenCalled();
    });

    it("refuses a name that resolves to one of them", async () => {
      resolved = ["192.0.2.1", "169.254.169.254"];
      expect((await deliver(HOOK)).ok).toBe(false);
      expect(fetcher).not.toHaveBeenCalled();
    });

    it("does not follow redirects", async () => {
      fetcher.mockResolvedValue(new Response(null, { status: 307, headers: { location: "http://169.254.169.254/" } }));
      const result = await deliver(HOOK);
      expect(result).toMatchObject({ ok: false, status: 307, detail: expect.stringMatching(/redirects/) });
      expect(fetcher).toHaveBeenCalledTimes(1);
      expect(fetcher.mock.calls[0][1]).toMatchObject({ method: "POST", redirect: "manual" });
    });
  });

  describe("results", () => {
    it("never repeat the address or what the other end said", async () => {
      fetcher.mockResolvedValue(new Response("internal page: password=hunter2", { status: 404 }));
      const missing = await deliver(HOOK);
      fetcher.mockRejectedValue(new TypeError(`Failed to parse ${HOOK}`));
      const broken = await deliver(HOOK);
      expect(JSON.stringify([missing, broken])).not.toMatch(/hunter2|secret-path|example\.com/);
      expect(missing.detail).toMatch(/404/);
    });

    it("says in plain words why nothing arrived", async () => {
      const reason = async (code: string) => {
        fetcher.mockRejectedValue(Object.assign(new TypeError("fetch failed"), { cause: { code } }));
        return (await deliver(HOOK)).detail;
      };
      expect(await reason("ENOTFOUND")).toMatch(/name could not be found/);
      expect(await reason("ECONNREFUSED")).toMatch(/Nothing answered/);
      expect(await reason("DEPTH_ZERO_SELF_SIGNED_CERT")).toMatch(/certificate/);
      expect(await reason("SOMETHING_NEW")).toMatch(/could not be sent/);
    });

    it("gives up on a destination that never answers", async () => {
      process.env.WEBHOOK_URL = HOOK;
      const { destinations, send } = await import("@/lib/alert-delivery");
      const [target] = await destinations();
      vi.useFakeTimers();
      fetcher.mockReturnValue(new Promise(() => undefined));
      const result = send(target, composeTest(0));
      await vi.advanceTimersByTimeAsync(4100);
      expect((await result).detail).toMatch(/No answer within 4 seconds/);
    });

    it("sends a login from the address as a header", async () => {
      await deliver("https://me:pw@ntfy.example.com/t");
      expect(fetcher.mock.calls[0][0]).toBe("https://ntfy.example.com/t");
      expect(fetcher.mock.calls[0][1].headers.authorization).toBe(`Basic ${btoa("me:pw")}`);
    });
  });

  describe("Telegram", () => {
    const telegram = async () => {
      const { destinations, send } = await import("@/lib/alert-delivery");
      const [target] = await destinations();
      return { target, result: await send(target, composeTest(Date.now())) };
    };

    it("needs a real token and a chat, and says which is missing", async () => {
      process.env.TELEGRAM_BOT_TOKEN = TOKEN;
      expect((await telegram()).result.detail).toMatch(/chat ID/);
      process.env.TELEGRAM_CHAT_ID = "-100123";
      expect((await telegram()).result.ok).toBe(true);
      expect(fetcher.mock.calls[0][0]).toBe(`https://api.telegram.org/bot${TOKEN}/sendMessage`);
      process.env.TELEGRAM_BOT_TOKEN = "123456:x/../../evil?aaaaaaaaaaaaaaaaaaaa";
      expect((await telegram()).result.detail).toMatch(/@BotFather/);
      expect(fetcher).toHaveBeenCalledTimes(1);
    });

    it("routes quota alerts to the selected topic and refuses a malformed topic", async () => {
      process.env.TELEGRAM_BOT_TOKEN = TOKEN;
      process.env.TELEGRAM_CHAT_ID = "-100123";
      process.env.TELEGRAM_THREAD_ID = "42";
      expect((await telegram()).result.ok).toBe(true);
      expect(JSON.parse(fetcher.mock.calls[0][1].body)).toMatchObject({ message_thread_id: 42, text: expect.stringContaining("📊 Usage Monitor") });
      process.env.TELEGRAM_THREAD_ID = "1";
      await telegram();
      expect(JSON.parse(fetcher.mock.calls[1][1].body)).not.toHaveProperty("message_thread_id");
      process.env.TELEGRAM_THREAD_ID = "bad";
      expect((await telegram()).result.ok).toBe(false);
      expect(fetcher).toHaveBeenCalledTimes(2);
    });

    it("passes on Telegram's own explanation", async () => {
      process.env.TELEGRAM_BOT_TOKEN = TOKEN;
      process.env.TELEGRAM_CHAT_ID = "42";
      fetcher.mockResolvedValue(Response.json({ ok: false, description: "Bad Request: chat not found" }, { status: 400 }));
      expect((await telegram()).result.detail).toBe("Telegram answered: Bad Request: chat not found.");
    });
  });

  describe("routes", () => {
    const post = async (body: unknown, token = "machine") => {
      const { POST } = await import("@/app/api/alerts/test/route");
      return POST(new Request("http://127.0.0.1/api/alerts/test", {
        method: "POST",
        headers: { "content-type": "application/json", "x-quota-token": token },
        body: JSON.stringify(body),
      }));
    };
    const get = async (token = "machine") => {
      const { GET } = await import("@/app/api/alerts/route");
      return GET(new Request("http://127.0.0.1/api/alerts", { headers: { "x-quota-token": token } }));
    };

    it("are for the admin only", async () => {
      expect((await post({}, "wrong")).status).toBe(401);
      expect((await get("wrong")).status).toBe(401);
      expect(fetcher).not.toHaveBeenCalled();
    });

    it("send a test, report what really happened, and log it", async () => {
      expect((await post({})).status).toBe(409);
      process.env.WEBHOOK_URL = HOOK;
      process.env.WEBHOOK_URL_2 = "https://ntfy.sh/hidden-topic";
      fetcher.mockImplementation(async (url: string) => new Response("", { status: url === HOOK ? 200 : 403 }));

      const both = await post({});
      expect(both.status).toBe(200);
      const answer = await both.json();
      expect(answer).toMatchObject({ ok: false, results: [{ key: "WEBHOOK_URL", ok: true }, { key: "WEBHOOK_URL_2", ok: false, status: 403 }] });
      expect(await (await post({ destination: "WEBHOOK_URL" })).json()).toMatchObject({ ok: true, results: [{ key: "WEBHOOK_URL" }] });

      const listing = await (await get()).json();
      expect(listing.log.map((e: { kind: string; status: string }) => [e.kind, e.status])).toEqual([["test", "sent"], ["test", "partial"]]);
      expect(listing.destinations).toEqual([
        { key: "WEBHOOK_URL", service: "json", host: "hooks.example.com", env: true },
        { key: "WEBHOOK_URL_2", service: "ntfy", host: "ntfy.sh", env: true },
      ]);
      expect(JSON.stringify([answer, listing])).not.toMatch(/secret-path|hidden-topic/);
    });

    it("refuse anything but a known destination", async () => {
      for (const body of [[], null, { destination: "http://x" }, { destination: 1 }, { url: HOOK }]) {
        expect((await post(body)).status, JSON.stringify(body)).toBe(400);
      }
    });

    it("limit how often a test can be sent", async () => {
      process.env.WEBHOOK_URL = HOOK;
      for (let i = 0; i < 5; i += 1) expect((await post({})).status).toBe(200);
      const denied = await post({});
      expect(denied.status).toBe(429);
      expect(Number(denied.headers.get("retry-after"))).toBeGreaterThan(0);
      expect(fetcher).toHaveBeenCalledTimes(5);
    });
  });
});
