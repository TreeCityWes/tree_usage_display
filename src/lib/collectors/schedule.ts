import { createHash } from "node:crypto";
import { stat } from "node:fs/promises";
import { CLI_LOGIN, cliLoginFile } from "@/lib/collectors/cli-login";
import { PROVIDER_ACCESS } from "@/lib/collectors/health";
import { isFlagSecret, readSecrets, SECRET_KEYS } from "@/lib/secrets";
import type { FeedSource, HealthCode } from "@/lib/types";

const MIN = 60_000;
export const BACKOFF_CAP_MS = 30 * MIN;
/** A provider may ask for longer than our own cap, but not for good. */
const RETRY_AFTER_CAP_MS = 6 * 60 * MIN;

/** The wait after the first failure; it doubles with each one after that. */
const FIRST_DELAY: Record<HealthCode, number> = {
  ok: 3 * MIN,
  off: 3 * MIN,
  "not-configured": 3 * MIN,
  // Usually over soon.
  network: MIN,
  "provider-down": 2 * MIN,
  "rate-limited": 5 * MIN,
  unknown: 3 * MIN,
  // The same request will be refused again until a person changes something, which is noticed separately.
  "login-expired": 10 * MIN,
  "key-rejected": 10 * MIN,
  "no-permission": 10 * MIN,
  "no-plan": 10 * MIN,
  "format-changed": 10 * MIN,
  paused: 10 * MIN,
};

/** How long to leave a failing provider alone after its `failures`th failure in a row. */
export function failureDelay(code: HealthCode, failures: number, retryAfterMs = 0): number {
  const own = Math.min(BACKOFF_CAP_MS, FIRST_DELAY[code] * 2 ** Math.min(10, Math.max(0, failures - 1)));
  return Math.max(own, Math.min(RETRY_AFTER_CAP_MS, retryAfterMs));
}

function fromEnv(name: string): string | undefined {
  return process.env[name]?.trim() || undefined;
}

/**
 * `values`: every credential the server holds, for removing them from provider messages.
 * `envKey`: the variable a provider's credential comes from when it is set in the server's
 * environment, where Settings cannot change it.
 */
export async function credentialsInUse(): Promise<{ values: string[]; envKey: (id: FeedSource) => string | undefined }> {
  const stored = await readSecrets();
  return {
    values: SECRET_KEYS.filter((name) => !isFlagSecret(name)).flatMap((name) =>
      [fromEnv(name), stored[name]].filter((v): v is string => Boolean(v)),
    ),
    envKey: (id) => {
      const access = PROVIDER_ACCESS[id];
      if (access?.kind !== "key") return undefined;
      const used = access.secrets.find((name) => fromEnv(name) ?? stored[name]);
      return used && fromEnv(used) ? used : undefined;
    },
  };
}

async function fileMark(file: string): Promise<string> {
  try {
    const s = await stat(file);
    return `${s.mtimeMs}:${s.size}:${s.ino}`;
  } catch {
    return "none";
  }
}

/**
 * What each provider would sign in with right now, as opaque marks to compare. `config` covers keys and
 * opt-ins (a hash, so no credential is kept in memory), `login` the CLI's own file, which is only stat'ed.
 */
export async function fingerprints(ids: FeedSource[]): Promise<Map<FeedSource, { config: string; login: string }>> {
  const clis = ["claude", "codex", "grok"] as const;
  const [stored, ...marks] = await Promise.all([readSecrets(), ...clis.map((cli) => fileMark(cliLoginFile(cli)))]);
  return new Map(
    ids.map((id) => {
      // A provider without an access entry is retried when any credential changes.
      const access = PROVIDER_ACCESS[id];
      const names = access ? [...access.secrets, ...((access.kind === "key" && access.with) || [])] : SECRET_KEYS;
      const values = names.map((name) => fromEnv(name) ?? stored[name] ?? "");
      const cli = CLI_LOGIN[id];
      return [
        id,
        {
          config: createHash("sha256").update(JSON.stringify(values)).digest("base64url"),
          login: cli ? marks[clis.indexOf(cli)] : "",
        },
      ];
    }),
  );
}
