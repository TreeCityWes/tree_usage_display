const SECRET_RE = /(Bearer\s+)\S+|(sk-kimi-[A-Za-z0-9_-]+)|(sk-ant[A-Za-z0-9_-]*)|(sk-[A-Za-z0-9_-]+)/gi;

export function sanitizeError(message: string) {
  return message.replace(SECRET_RE, "[redacted]").replace(/[A-Za-z]:\\Users\\[^\\]+/g, "~");
}

export class CollectorError extends Error {
  status?: number;
  constructor(message: string, status?: number) {
    super(sanitizeError(message));
    this.status = status;
  }
}

export async function fetchJson(
  url: string,
  init: RequestInit = {},
  timeoutMs = 8000,
): Promise<{ status: number; json: unknown }> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, cache: "no-store", signal: ctrl.signal });
    const json = await res.json().catch(() => null);
    if (!res.ok) {
      const fromBody =
        json && typeof json === "object" && "error" in json
          ? JSON.stringify((json as { error: unknown }).error)
          : res.statusText;
      throw new CollectorError(`${res.status} ${fromBody || "request failed"}`, res.status);
    }
    return { status: res.status, json };
  } catch (err) {
    if (err instanceof CollectorError) throw err;
    if (err instanceof Error && err.name === "AbortError") {
      throw new CollectorError(`Timed out after ${timeoutMs}ms`);
    }
    throw new CollectorError(err instanceof Error ? err.message : "Request failed");
  } finally {
    clearTimeout(timer);
  }
}

export function env(name: string) {
  const value = process.env[name]?.trim();
  return value ? value : undefined;
}

export function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

export function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

export function num(value: unknown): number | null {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  return Number.isFinite(n) ? n : null;
}
