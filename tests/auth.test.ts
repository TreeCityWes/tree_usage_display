import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { TOKEN_HEADER } from "@/lib/auth";
import { adminGuard } from "@/lib/admin-auth";

const URL_BASE = "http://localhost/api/ingest";
const ENV_KEY = "QUOTA_TOKEN";

describe("adminGuard", () => {
  const original = process.env[ENV_KEY];

  beforeEach(() => {
    delete process.env[ENV_KEY];
  });

  afterEach(() => {
    if (original === undefined) {
      delete process.env[ENV_KEY];
    } else {
      process.env[ENV_KEY] = original;
    }
  });

  it("requires an admin when the token is unset", async () => {
    const request = new Request(URL_BASE, { headers: {} });
    request.headers.set(TOKEN_HEADER, "anything");
    expect(await adminGuard(request)).not.toBeNull();
  });

  it("returns null when header token matches", async () => {
    process.env[ENV_KEY] = "secret-token";
    const request = new Request(URL_BASE, { headers: {} });
    request.headers.set(TOKEN_HEADER, "secret-token");
    expect(await adminGuard(request)).toBeNull();
  });

  it("returns 401 JSON when header token mismatches", async () => {
    process.env[ENV_KEY] = "secret-token";
    const request = new Request(URL_BASE, { headers: {} });
    request.headers.set(TOKEN_HEADER, "wrong-token");
    const response = await adminGuard(request);
    expect(response).not.toBeNull();
    expect(response!.status).toBe(401);
    await expect(response!.json()).resolves.toEqual({
      error: "Authentication required.",
    });
  });

  it("rejects a ?token= query param — header only, so tokens stay out of logs", async () => {
    process.env[ENV_KEY] = "secret-token";
    const request = new Request(`${URL_BASE}?token=secret-token`, {
      headers: {},
    });
    const response = await adminGuard(request);
    expect(response).not.toBeNull();
    expect(response!.status).toBe(401);
  });

  it("returns 401 when no token provided at all", async () => {
    process.env[ENV_KEY] = "secret-token";
    const request = new Request(URL_BASE, { headers: {} });
    const response = await adminGuard(request);
    expect(response).not.toBeNull();
    expect(response!.status).toBe(401);
    await expect(response!.json()).resolves.toEqual({
      error: "Authentication required.",
    });
  });
});
