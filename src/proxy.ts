import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { APP_SLOT_BYTES, FIRMWARE_UPLOAD_PATH } from "@/lib/firmware-limits";

/**
 * Stateless perimeter checks on every request (Next's middleware-successor —
 * see node_modules/next/dist/docs on the proxy file convention; it must not
 * share state with route handlers, so sessions live in lib/admin-auth.ts).
 *
 * - Host allowlist on all routes: IP literals, localhost, *.ts.net
 *   (Tailscale), plus ALLOWED_HOSTS. A browser lured to attacker.example that
 *   DNS-rebinds to this box sends `Host: attacker.example` and gets a 403,
 *   which kills the rebinding read/write path.
 * - Cross-origin mutation checks: when a browser sends an Origin header on a
 *   write, it must match the Host; JSON bodies only. Machine clients (curl,
 *   the ESP32) send no Origin and are untouched.
 * - Security headers on everything.
 */

const MUTATING = new Set(["POST", "PATCH", "PUT", "DELETE"]);
/** Methods whose body must be JSON. DELETE stays exempt — ours carry no body. */
const NEEDS_JSON = new Set(["POST", "PATCH", "PUT"]);

function stripPort(host: string): string {
  if (host.startsWith("[")) {
    const end = host.indexOf("]");
    return end >= 0 ? host.slice(0, end + 1) : host;
  }
  const colon = host.indexOf(":");
  return colon >= 0 ? host.slice(0, colon) : host;
}

const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;

export function hostAllowed(hostHeader: string | null): boolean {
  if (!hostHeader) return false;
  const host = stripPort(hostHeader.trim().toLowerCase());
  if (!host) return false;
  if (IPV4.test(host)) return true;
  if (host.startsWith("[") && host.endsWith("]")) return true; // IPv6 literal
  if (host === "localhost" || host.endsWith(".localhost")) return true;
  if (host.endsWith(".ts.net")) return true;
  const extra = process.env.ALLOWED_HOSTS;
  if (extra) {
    for (const entry of extra.split(",")) {
      const allowed = stripPort(entry.trim().toLowerCase());
      if (allowed && allowed === host) return true;
    }
  }
  return false;
}

/** Origin, when a browser sends one on a write, must point at this very host. */
export function originMatchesHost(origin: string | null, hostHeader: string | null): boolean {
  if (origin === null) return true; // curl / ESP32 / same-origin GET-navigations
  if (!hostHeader) return false;
  let originHost: string;
  try {
    originHost = new URL(origin).host;
  } catch {
    return false; // includes the literal "null" opaque origin
  }
  return originHost.toLowerCase() === hostHeader.trim().toLowerCase();
}

/**
 * The firmware upload is the one non-JSON write: a raw .bin body. It still
 * needs a non-simple content type (octet-stream forces a CORS preflight, so a
 * foreign page cannot send it), and the Origin check above still applies.
 */
function isFirmwareUpload(request: Request): boolean {
  return request.method === "POST" && new URL(request.url).pathname === FIRMWARE_UPLOAD_PATH;
}

export function contentTypeOk(request: Request): boolean {
  if (!NEEDS_JSON.has(request.method)) return true;
  // The type itself, not its parameters: a browser sends "text/plain; x=application/json" without a preflight.
  const type = (request.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  return type === (isFirmwareUpload(request) ? "application/octet-stream" : "application/json");
}

/** Route handlers buffer request.json() whole, so cap what they can be fed. */
export const MAX_BODY_BYTES = 256 * 1024;

/**
 * null = fine; otherwise the rejection. Bodies without a Content-Length get
 * 411 — every JSON body our clients send (fetch, curl, the smoke script)
 * carries one, and an unbounded chunked body is exactly the DoS this blocks.
 */
export function bodySizeCheck(request: Request): Response | null {
  if (!NEEDS_JSON.has(request.method)) return null;
  const raw = request.headers.get("content-length");
  if (raw === null) {
    return NextResponse.json(
      { error: "Mutations must send a Content-Length header." },
      { status: 411 },
    );
  }
  const length = Number(raw);
  if (!Number.isFinite(length) || length < 0) {
    return NextResponse.json({ error: "Invalid Content-Length." }, { status: 400 });
  }
  const limit = isFirmwareUpload(request) ? APP_SLOT_BYTES : MAX_BODY_BYTES;
  if (length > limit) {
    return NextResponse.json(
      { error: `Request body too large (limit ${limit} bytes).` },
      { status: 413 },
    );
  }
  return null;
}

function forbidden(error: string): Response {
  return NextResponse.json({ error }, { status: 403 });
}

/**
 * `npm run firmware:bundle` writes to public/firmware, which Next serves after a restart. An image built with
 * secrets.h holds the Wi-Fi password, and nothing fetches it from there: a board uses /api/firmware/image.
 */
function isBuiltFirmware(request: Request): boolean {
  const { pathname } = new URL(request.url);
  try {
    return /^\/+firmware(\/|$)/i.test(decodeURIComponent(pathname));
  } catch {
    return false; // Not a path Next can map to a file either.
  }
}

/** The decision alone, on a plain Request, so tests can exercise it directly. */
export function perimeterCheck(request: Request): Response | null {
  const host = request.headers.get("host");
  if (!hostAllowed(host)) {
    return forbidden(
      "Host not allowed. Reach this server by IP, localhost, a *.ts.net name, or add the name to ALLOWED_HOSTS.",
    );
  }
  if (isBuiltFirmware(request)) return NextResponse.json({ error: "Not found." }, { status: 404 });
  if (MUTATING.has(request.method) && request.url.includes("/api/")) {
    const pathname = new URL(request.url).pathname;
    if (pathname.startsWith("/api/")) {
      if (!originMatchesHost(request.headers.get("origin"), host)) {
        return forbidden("Cross-origin writes are not allowed.");
      }
      if (!contentTypeOk(request)) {
        return NextResponse.json(
          {
            error: isFirmwareUpload(request)
              ? "Firmware uploads must send Content-Type: application/octet-stream."
              : "Mutations must send Content-Type: application/json.",
          },
          { status: 415 },
        );
      }
      const tooBig = bodySizeCheck(request);
      if (tooBig) return tooBig;
    }
  }
  return null;
}

function policy(nonce: string) {
  const dev = process.env.NODE_ENV !== "production";
  const csp = [
    "default-src 'self'",
    // Next and the palette bootstrap share a fresh nonce for each response.
    `script-src 'self' 'nonce-${nonce}'${dev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    `connect-src 'self'${dev ? " ws: wss:" : ""}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
  return csp;
}

export function applySecurityHeaders(response: Response, nonce = crypto.randomUUID()): Response {
  response.headers.set("Content-Security-Policy", policy(nonce));
  response.headers.set("X-Frame-Options", "DENY");
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("Referrer-Policy", "no-referrer");
  return response;
}

export function proxy(request: NextRequest): Response {
  const rejected = perimeterCheck(request);
  if (rejected) return applySecurityHeaders(rejected);
  const nonce = crypto.randomUUID();
  const headers = new Headers(request.headers);
  headers.set("x-nonce", nonce);
  headers.set("content-security-policy", policy(nonce));
  return applySecurityHeaders(NextResponse.next({ request: { headers } }), nonce);
}
