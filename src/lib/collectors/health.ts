import type { CollectorProviderStatus, CollectorStatus, FeedSource, FixStep, HealthCode } from "@/lib/types";

/**
 * What a provider's state means and what to do about it. Pure and free of
 * server imports, so the web UI uses the same rules as the runner.
 *
 * Causes are read from HTTP statuses, the provider's own error types and Node's
 * network codes, never from the wording of our messages.
 */

// ------------------------------------------------------------------ access

/** How each provider is reached. A source missing here still works, with general advice. */
type Access =
  | {
      kind: "login";
      /** What the user signs in with. */
      app: string;
      /** Starting the CLI renews its own login. */
      renew: string;
      signIn: string;
      secrets: string[];
    }
  | {
      kind: "key";
      noun: string;
      /** Where a new one comes from. */
      url: string;
      site: string;
      /** What the key must be, when an ordinary key is refused. */
      needs?: string;
      /** Names the value may be stored under, in the order the collector tries them. */
      secrets: string[];
      /** Other settings it is used with. */
      with?: string[];
    }
  | { kind: "flag"; secrets: string[] };

const claude: Access = {
  kind: "login",
  app: "Claude Code",
  renew: "claude",
  signIn: "claude auth login",
  secrets: ["CLAUDE_USAGE"],
};
const antigravity: Access = { kind: "flag", secrets: ["ANTIGRAVITY_USAGE"] };

export const PROVIDER_ACCESS: Partial<Record<FeedSource, Access>> = {
  claude,
  "claude-fable": claude,
  codex: { kind: "login", app: "Codex", renew: "codex", signIn: "codex login", secrets: ["CODEX_USAGE"] },
  "grok-sub": { kind: "login", app: "Grok", renew: "grok login", signIn: "grok login", secrets: ["GROK_USAGE"] },
  openai: {
    kind: "key",
    noun: "admin key",
    url: "https://platform.openai.com/settings/organization/admin-keys",
    site: "platform.openai.com",
    needs: "It must be an admin key that may read usage, made by an owner of the organization.",
    secrets: ["OPENAI_ADMIN_KEY"],
  },
  anthropic: {
    kind: "key",
    noun: "admin key",
    url: "https://console.anthropic.com/settings/admin-keys",
    site: "the Claude Console",
    needs: "It must be an admin key (sk-ant-admin…), made by an admin of the organization.",
    secrets: ["ANTHROPIC_ADMIN_KEY"],
  },
  opencode: {
    kind: "key",
    noun: "key",
    url: "https://opencode.ai/auth",
    site: "opencode.ai",
    needs: "It must be an OpenCode Go plan key (oc_sk_…).",
    secrets: ["OPENCODE_API_KEY"],
  },
  kimi: {
    kind: "key",
    noun: "key",
    url: "https://www.kimi.com/code/console",
    site: "kimi.com",
    needs: "It must be a Kimi Code key (sk-kimi-…).",
    secrets: ["MOONSHOT_API_KEY", "KIMI_API_KEY", "KIMI_CODING_API_KEY"],
  },
  "kimi-api": {
    kind: "key",
    noun: "key",
    url: "https://platform.moonshot.ai/console/api-keys",
    site: "platform.moonshot.ai",
    secrets: ["MOONSHOT_PLATFORM_KEY", "MOONSHOT_API_KEY", "KIMI_API_KEY", "KIMI_CODING_API_KEY"],
  },
  zai: {
    kind: "key",
    noun: "key",
    url: "https://z.ai/manage-apikey/apikey-list",
    site: "z.ai",
    secrets: ["ZAI_API_KEY", "GLM_API_KEY"],
  },
  grok: {
    kind: "key",
    noun: "management key",
    url: "https://console.x.ai",
    site: "console.x.ai",
    needs: "It must be a management key (xai-token-…), and the team ID in Settings must be the same team.",
    secrets: ["XAI_MANAGEMENT_KEY"],
    with: ["XAI_TEAM_ID"],
  },
  cursor: {
    kind: "key",
    noun: "session cookie",
    url: "https://cursor.com/dashboard",
    site: "cursor.com",
    needs: "Copy the WorkosCursorSessionToken cookie while you are signed in there.",
    secrets: ["CURSOR_COOKIE"],
    with: ["CURSOR_USER_ID"],
  },
  antigravity,
  "antigravity-3p": antigravity,
  ollama: {
    kind: "key",
    noun: "key",
    url: "https://ollama.com/settings/keys",
    site: "ollama.com",
    secrets: ["OLLAMA_API_KEY"],
  },
  elevenlabs: {
    kind: "key",
    noun: "key",
    url: "https://elevenlabs.io/app/developers/api-keys",
    site: "elevenlabs.io",
    needs: "If you restrict it, allow read access to User.",
    secrets: ["ELEVENLABS_API_KEY"],
  },
  copilot: {
    kind: "key",
    noun: "token",
    url: "https://github.com/settings/personal-access-tokens",
    site: "github.com",
    needs: "It must be a fine-grained token with one account permission: Plan, read-only.",
    secrets: ["COPILOT_USAGE_TOKEN"],
  },
  openrouter: {
    kind: "key",
    noun: "key",
    url: "https://openrouter.ai/settings/keys",
    site: "openrouter.ai",
    needs: "An organization account needs a management key.",
    secrets: ["OPENROUTER_API_KEY"],
  },
  deepseek: {
    kind: "key",
    noun: "key",
    url: "https://platform.deepseek.com/api_keys",
    site: "platform.deepseek.com",
    secrets: ["DEEPSEEK_API_KEY"],
  },
};

// ------------------------------------------------------------ classification

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

/** The provider's own machine-readable error names: `{error:{type,code}}`, `{type}`, `{code}` and close relatives. */
function errorTypes(body: unknown): string {
  const root = record(body);
  const error = record(root?.error);
  const details = record(error?.details);
  // ElevenLabs.
  const detail = record(root?.detail);
  return [root?.type, root?.code, error?.type, error?.code, error?.status, details?.error_code, detail?.type, detail?.code]
    .filter((v): v is string => typeof v === "string")
    .join(" ")
    .toLowerCase();
}

const AUTH_TYPE = /auth_?error|authentication|unauthenticated|invalid_api_key|invalid_token|token_(expired|revoked)/;
const EMPTY_TYPE = /insufficient_quota|exceeded_current_quota|billing/;

/** What an HTTP refusal means, from its status and the provider's error type. */
export function classifyHttp(status: number, body?: unknown): HealthCode {
  const type = errorTypes(body);
  if (status === 401) return "key-rejected";
  if (status === 402) return "no-plan";
  if (status === 429) return EMPTY_TYPE.test(type) ? "no-plan" : "rate-limited";
  if (status === 408 || status >= 500) return "provider-down";
  if (status >= 400 && AUTH_TYPE.test(type)) return "key-rejected";
  if (status === 403) return "no-permission";
  // The address or the request is no longer what the provider expects.
  if (status >= 400) return "format-changed";
  return "unknown";
}

/** The Node code behind fetch's bare "fetch failed" ("ENOTFOUND", "ECONNREFUSED"), or null when it is no network error. */
export function networkCode(err: unknown): string | null {
  let node: unknown = err;
  for (let i = 0; i < 4 && node; i += 1) {
    const e = node as { code?: unknown; cause?: unknown; errors?: unknown };
    if (typeof e.code === "string" && /^(E[A-Z_]+|UND_ERR_\w+|CERT_\w+|DEPTH_\w+|SELF_SIGNED\w*|UNABLE_TO\w+)$/.test(e.code)) {
      return e.code;
    }
    node = e.cause ?? (Array.isArray(e.errors) ? e.errors[0] : undefined);
  }
  return null;
}

/** `Retry-After` in ms: seconds or an HTTP date. Undefined when absent, unreadable or already past. */
export function parseRetryAfter(value: string | null | undefined, now: number): number | undefined {
  const text = value?.trim();
  if (!text) return undefined;
  const ms = /^\d+(\.\d+)?$/.test(text) ? Number(text) * 1000 : Date.parse(text) - now;
  return Number.isFinite(ms) && ms > 0 ? ms : undefined;
}

// ------------------------------------------------------------------ meaning

/** Not reporting although it is meant to. Off and never set up are choices, not problems. */
export function isProblem(code: HealthCode): boolean {
  return code !== "ok" && code !== "off" && code !== "not-configured";
}

/** Usually over by itself, so it is worth a notice only when it lasts. */
const PASSING: ReadonlySet<HealthCode> = new Set(["network", "provider-down", "rate-limited"]);
/** As long as a feed may go unread before the screens mark it stale (STALE_FEED_MS). */
export const PASSING_MS = 10 * 60 * 1000;

/** The user should look at this now: not a hiccup, and not a provider that has yet to be checked. */
export function needsAttention(p: CollectorProviderStatus, now: number): boolean {
  if (!isProblem(p.code) || p.checkedAt === undefined) return false;
  return !PASSING.has(p.code) || now - (p.since ?? now) >= PASSING_MS;
}

/** Most in need of a person first. */
const URGENCY: HealthCode[] = [
  "key-rejected",
  "login-expired",
  "no-permission",
  "no-plan",
  "paused",
  "format-changed",
  "unknown",
  "network",
  "provider-down",
  "rate-limited",
];

/** Problems, the one most in need of a person first, then the one that has lasted longest. */
export function problemsFirst(providers: readonly CollectorProviderStatus[]): CollectorProviderStatus[] {
  const rank = (p: CollectorProviderStatus) => URGENCY.indexOf(p.code);
  return providers
    .filter((p) => isProblem(p.code) && p.checkedAt !== undefined)
    .sort((a, b) => rank(a) - rank(b) || (a.since ?? 0) - (b.since ?? 0));
}

/** Feeds that share one login fail together and are fixed together. */
export function sameCause(a: CollectorProviderStatus, b: CollectorProviderStatus): boolean {
  const access = PROVIDER_ACCESS[a.id];
  return a.code === b.code && access !== undefined && access === PROVIDER_ACCESS[b.id];
}

export type OverallHealth = "ok" | "degraded" | "down" | "paused" | "starting" | "not-configured";

/** One word for the whole server, as GET /api/health reports it. */
export function overallHealth(status: Pick<CollectorStatus, "lastAt" | "providers">, now: number, paused = false): OverallHealth {
  if (paused) return "paused";
  if (status.lastAt === null) return "starting";
  const used = status.providers.filter((p) => p.code !== "off" && p.code !== "not-configured" && p.checkedAt !== undefined);
  if (used.length === 0) return "not-configured";
  const bad = used.filter((p) => needsAttention(p, now)).length;
  return bad === 0 ? "ok" : bad === used.length ? "down" : "degraded";
}

const SETTINGS: Pick<FixStep, "href" | "linkLabel"> = { href: "/config#feeds", linkLabel: "Open feed settings" };

/** The default words for a code. `envKey` names the variable when the value comes from the server's environment. */
export function describeHealth(
  id: FeedSource,
  label: string,
  code: HealthCode,
  envKey?: string,
): Pick<CollectorProviderStatus, "title" | "fix"> {
  const access = PROVIDER_ACCESS[id];
  const key = access?.kind === "key" ? access : null;
  const noun = key?.noun ?? "key";
  const wait: FixStep = { text: "Nothing to do yet. It is tried again by itself, less often the longer this lasts." };

  /** Get a new credential, then put it where this server reads it. */
  const replace = (): FixStep[] => [
    {
      text: `Get a new ${noun}${key ? ` from ${key.site}` : ""}.${key?.needs ? ` ${key.needs}` : ""}`,
      ...(key ? { href: key.url, linkLabel: `Open ${key.site}` } : {}),
    },
    envKey
      ? { text: `This one is set in the server's environment. Replace ${envKey} there (usually the .env file), then restart the server.` }
      : { text: `Paste it into Settings, under ${label}. It is tried at once.`, ...SETTINGS },
  ];

  switch (code) {
    case "ok":
      return { title: `${label} is working`, fix: [] };
    case "off":
      return { title: `${label} is switched off`, fix: [] };
    case "not-configured":
      return { title: `${label} is not set up`, fix: [{ text: "Add it in Settings if you use it.", ...SETTINGS }] };
    case "login-expired":
      return {
        title: `The ${label} login has expired`,
        fix:
          access?.kind === "login"
            ? [
                { text: "On the computer that runs this server, open a terminal and run this:", command: access.renew },
                access.signIn === access.renew
                  ? { text: "Finish signing in. The new login is noticed within a few seconds." }
                  : { text: "The new login is noticed within a few seconds. If it is not, sign in again:", command: access.signIn },
              ]
            : [{ text: `Sign in to ${label} again on the computer that runs this server.` }],
      };
    case "key-rejected":
      return { title: `${label} did not accept the ${noun}`, fix: replace() };
    case "no-permission":
      return {
        title: `${label} will not let this ${access?.kind === "login" ? "login" : noun} read usage`,
        fix:
          access?.kind === "login"
            ? [{ text: "On the computer that runs this server, sign in again with the account that has the plan:", command: access.signIn }]
            : replace(),
      };
    case "rate-limited":
      return { title: `${label} asked for fewer requests`, fix: [wait] };
    case "provider-down":
      return { title: `${label} is having trouble`, fix: [wait] };
    case "network":
      return {
        title: `${label} could not be reached`,
        fix: [{ text: "If other providers fail too, check the server's internet connection. If not, wait: it is tried again by itself." }],
      };
    case "format-changed":
      return {
        title: `${label} changed how it reports usage`,
        fix: [{ text: "Update this app: its reader for this provider no longer fits. Until then the last reading stays on screen." }],
      };
    case "no-plan":
      return {
        title: `No ${label} plan was found on this account`,
        fix: [
          { text: "Check that the account you connected is the one with the plan." },
          { text: "If you do not have this plan, switch the feed off.", ...SETTINGS },
        ],
      };
    case "paused":
      return { title: `${label} is paused`, fix: [{ text: "Switch its collection off and on again in Settings to retry.", ...SETTINGS }] };
    case "unknown":
      return { title: `${label} could not be read`, fix: [{ text: "Check it again. If it keeps failing, the technical details say what came back." }] };
  }
}

/** "5 minutes", "3 hours", "20 days". For how long something has lasted. */
export function lasted(ms: number): string {
  const minutes = Math.max(0, Math.floor(ms / 60_000));
  const unit = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
  if (minutes < 1) return "less than a minute";
  if (minutes < 60) return unit(minutes, "minute");
  if (minutes < 48 * 60) return unit(Math.floor(minutes / 60), "hour");
  return unit(Math.floor(minutes / (24 * 60)), "day");
}
