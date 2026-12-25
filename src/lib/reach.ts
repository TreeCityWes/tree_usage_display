import type { ServerInfo } from "@/lib/day-clock";

/** How other devices reach this server: phones by a link or QR code, the small display by host, port and path. */

type Interfaces = Record<string, { address: string; family: string | number; internal: boolean }[] | undefined>;

const HOME = /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/;
const TAILNET = /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./;
/** Bridges for containers and virtual machines: nothing outside this computer can reach them. */
const VIRTUAL = /^(docker|br-|veth|virbr|vmnet|vboxnet|cni|podman|lxc|vEthernet)/i;

/** The IPv4 addresses other devices might reach, the home network first. Takes `os.networkInterfaces()`. */
export function reachableAddresses(interfaces: Interfaces): ServerInfo["addresses"] {
  const found = Object.entries(interfaces)
    .filter(([name]) => !VIRTUAL.test(name))
    .flatMap(([, list]) => list ?? [])
    .filter((item) => !item.internal && (item.family === "IPv4" || item.family === 4) && !item.address.startsWith("169.254."))
    .map(({ address }) => ({ address, kind: TAILNET.test(address) ? ("tailnet" as const) : ("lan" as const) }));
  const rank = (a: (typeof found)[number]) => (a.kind === "tailnet" ? 2 : HOME.test(a.address) ? 0 : 1);
  return found.sort((a, b) => rank(a) - rank(b)).slice(0, 6);
}

/** True for an address that means "this same computer", which is no use to any other device. */
export function isLoopback(origin: string): boolean {
  try {
    const host = new URL(origin).hostname.replace(/^\[|\]$/g, "");
    return host === "localhost" || host.endsWith(".localhost") || host === "::1" || host === "0.0.0.0" || /^127\./.test(host);
  } catch {
    return false;
  }
}

/** What someone typed ("192.168.1.80", "pi.local:3000") as an origin, or null. Fills in http and the port. */
export function toOrigin(typed: string, port: number | null): string | null {
  const text = typed.trim();
  if (!text || /\s/.test(text)) return null;
  const scheme = /^https?:\/\//i.test(text);
  try {
    const url = new URL(scheme ? text : `http://${text}`);
    if (!url.hostname || url.username || url.password) return null;
    // Digits and dots must be a whole address: a browser reads "192.168" as 192.0.0.168.
    const host = text.replace(/^https?:\/\//i, "").split(/[:/]/)[0];
    if (/^[\d.]+$/.test(host) && host.split(".").length !== 4) return null;
    if (!scheme && !url.port && port) url.port = String(port);
    return url.origin;
  } catch {
    return null;
  }
}

/** The addresses to offer for a phone: this page's own when it works elsewhere, else the server's. */
export function phoneOrigins(origin: string, server: Pick<ServerInfo, "addresses" | "port"> | null): string[] {
  if (!origin) return [];
  if (!isLoopback(origin)) return [origin];
  const port = server?.port ?? (Number(new URL(origin).port) || 80);
  return (server?.addresses ?? []).map(({ address }) => new URL(`http://${address}:${port}`).origin);
}

export type BoardTarget = { host: string; port: string; path: string; https: boolean };

/**
 * What to type into the small display's setup page. It is on the home Wi-Fi
 * only, so a tailnet name or this computer's own "localhost" is swapped for the
 * server's home address. Null when no address is known.
 */
export function boardTarget(origin: string, server: Pick<ServerInfo, "addresses" | "port"> | null): BoardTarget | null {
  if (!origin) return null;
  const url = new URL(origin);
  const path = "/api/device";
  const lan = server?.addresses.find((a) => a.kind === "lan");
  const away = isLoopback(origin) || url.hostname.endsWith(".ts.net") || TAILNET.test(url.hostname);
  if (away) {
    const port = server?.port ?? (isLoopback(origin) ? Number(url.port) || 80 : null);
    return lan && port ? { host: lan.address, port: String(port), path, https: false } : null;
  }
  const https = url.protocol === "https:";
  return { host: url.hostname, port: url.port || (https ? "443" : "80"), path, https };
}
