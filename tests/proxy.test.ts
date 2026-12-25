import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  MAX_BODY_BYTES,
  applySecurityHeaders,
  bodySizeCheck,
  contentTypeOk,
  hostAllowed,
  originMatchesHost,
  perimeterCheck,
} from "../src/proxy";

describe("proxy perimeter", () => {
  const originalAllowed = process.env.ALLOWED_HOSTS;

  beforeEach(() => {
    delete process.env.ALLOWED_HOSTS;
  });

  afterEach(() => {
    if (originalAllowed === undefined) delete process.env.ALLOWED_HOSTS;
    else process.env.ALLOWED_HOSTS = originalAllowed;
  });

  describe("hostAllowed", () => {
    it("accepts IP literals, localhost, and Tailscale names", () => {
      expect(hostAllowed("192.168.1.50:43127")).toBe(true);
      expect(hostAllowed("10.0.0.2")).toBe(true);
      expect(hostAllowed("[::1]:43127")).toBe(true);
      expect(hostAllowed("localhost:3000")).toBe(true);
      expect(hostAllowed("monitor.localhost")).toBe(true);
      expect(hostAllowed("machine.tailnet-1234.ts.net")).toBe(true);
    });

    it("rejects other DNS names — the DNS-rebinding path", () => {
      expect(hostAllowed("attacker.example")).toBe(false);
      expect(hostAllowed("attacker.example:43127")).toBe(false);
      expect(hostAllowed("ts.net.evil.com")).toBe(false);
      expect(hostAllowed(null)).toBe(false);
      expect(hostAllowed("")).toBe(false);
    });

    it("honors ALLOWED_HOSTS entries, case-insensitively, port-stripped", () => {
      process.env.ALLOWED_HOSTS = "monitor.lan, Usage.Example.Com";
      expect(hostAllowed("monitor.lan:43127")).toBe(true);
      expect(hostAllowed("usage.example.com")).toBe(true);
      expect(hostAllowed("other.example.com")).toBe(false);
    });
  });

  describe("originMatchesHost", () => {
    it("no Origin header (curl, the ESP32) always passes", () => {
      expect(originMatchesHost(null, "192.168.1.50:43127")).toBe(true);
    });

    it("a same-host Origin passes; foreign and opaque origins fail", () => {
      expect(originMatchesHost("http://192.168.1.50:43127", "192.168.1.50:43127")).toBe(true);
      expect(originMatchesHost("http://evil.example", "192.168.1.50:43127")).toBe(false);
      expect(originMatchesHost("null", "192.168.1.50:43127")).toBe(false);
    });
  });

  describe("contentTypeOk", () => {
    it("requires JSON on POST/PATCH/PUT and leaves GET/DELETE alone", () => {
      const post = (type?: string) =>
        new Request("http://localhost/api/ingest", {
          method: "POST",
          headers: type ? { "content-type": type } : {},
          body: "{}",
        });
      expect(contentTypeOk(post("application/json"))).toBe(true);
      expect(contentTypeOk(post("application/json; charset=utf-8"))).toBe(true);
      expect(contentTypeOk(post("text/plain"))).toBe(false);
      expect(contentTypeOk(post("text/plain; x=application/json"))).toBe(false);
      expect(contentTypeOk(post())).toBe(false);
      expect(contentTypeOk(new Request("http://localhost/api/config"))).toBe(true);
      expect(
        contentTypeOk(new Request("http://localhost/api/config?id=x", { method: "DELETE" })),
      ).toBe(true);
    });
  });

  describe("bodySizeCheck", () => {
    const post = (headers: Record<string, string>) =>
      new Request("http://localhost/api/ingest", { method: "POST", headers, body: "{}" });

    it("leaves GET and DELETE alone", () => {
      expect(bodySizeCheck(new Request("http://localhost/api/config"))).toBeNull();
      expect(
        bodySizeCheck(new Request("http://localhost/api/config?id=x", { method: "DELETE" })),
      ).toBeNull();
    });

    it("accepts a body under the limit", () => {
      expect(bodySizeCheck(post({ "content-length": "2" }))).toBeNull();
      expect(bodySizeCheck(post({ "content-length": String(MAX_BODY_BYTES) }))).toBeNull();
    });

    it("411s a mutation without a Content-Length (unbounded chunked body)", () => {
      expect(bodySizeCheck(post({}))?.status).toBe(411);
    });

    it("400s a garbage Content-Length", () => {
      expect(bodySizeCheck(post({ "content-length": "banana" }))?.status).toBe(400);
    });

    it("413s a body over the limit", () => {
      expect(bodySizeCheck(post({ "content-length": String(MAX_BODY_BYTES + 1) }))?.status).toBe(413);
    });
  });

  describe("perimeterCheck", () => {
    const req = (init: { method?: string; url?: string; headers?: Record<string, string> }) =>
      new Request(init.url ?? "http://localhost/api/config", {
        method: init.method ?? "GET",
        headers: init.headers ?? {},
      });

    it("403s a request for a disallowed Host on any route", async () => {
      const res = perimeterCheck(
        req({ url: "http://attacker.example/", headers: { host: "attacker.example" } }),
      );
      expect(res?.status).toBe(403);
    });

    it("passes device-style GETs by IP untouched", () => {
      expect(
        perimeterCheck(
          req({ url: "http://192.168.1.50:43127/api/device", headers: { host: "192.168.1.50:43127" } }),
        ),
      ).toBeNull();
    });

    it("keeps built firmware, which can hold the Wi-Fi password, off the web", () => {
      const get = (path: string) => perimeterCheck(req({ url: `http://localhost${path}`, headers: { host: "localhost" } }))?.status;
      for (const path of ["/firmware/usage-monitor-app.bin", "/%66irmware/firmware.factory.bin", "//firmware/x", "/firmware%2Fx"]) {
        expect(get(path), path).toBe(404);
      }
      expect(get("/api/firmware/image")).toBeUndefined();
      expect(get("/firmware-notes")).toBeUndefined();
    });

    it("blocks a cross-origin browser write and allows the same-origin one", () => {
      const cross = perimeterCheck(
        new Request("http://localhost:43127/api/config", {
          method: "PATCH",
          headers: {
            host: "localhost:43127",
            origin: "http://evil.example",
            "content-type": "application/json",
          },
          body: "{}",
        }),
      );
      expect(cross?.status).toBe(403);

      const same = perimeterCheck(
        new Request("http://localhost:43127/api/config", {
          method: "PATCH",
          headers: {
            host: "localhost:43127",
            origin: "http://localhost:43127",
            "content-type": "application/json",
            // fetch()'s Headers never carry content-length; a real HTTP
            // request does, and the size check requires it.
            "content-length": "2",
          },
          body: "{}",
        }),
      );
      expect(same).toBeNull();
    });

    it("413s an oversize mutation at the perimeter", () => {
      const res = perimeterCheck(
        new Request("http://localhost:43127/api/ingest", {
          method: "POST",
          headers: {
            host: "localhost:43127",
            "content-type": "application/json",
            "content-length": String(MAX_BODY_BYTES + 1),
          },
          body: "{}",
        }),
      );
      expect(res?.status).toBe(413);
    });

    it("415s a mutation without a JSON content-type", () => {
      const res = perimeterCheck(
        new Request("http://localhost:43127/api/ingest", {
          method: "POST",
          headers: { host: "localhost:43127", "content-type": "text/plain" },
          body: "x",
        }),
      );
      expect(res?.status).toBe(415);
    });
  });

  it("stamps the security headers, CSP included", () => {
    const res = applySecurityHeaders(new Response("ok"));
    expect(res.headers.get("x-frame-options")).toBe("DENY");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("referrer-policy")).toBe("no-referrer");
    const csp = res.headers.get("content-security-policy") ?? "";
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
  });
});
