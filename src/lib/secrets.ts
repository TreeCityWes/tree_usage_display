import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";

/**
 * File-backed credential store, so a user can paste keys into /config instead of
 * editing .env. Server-only: never import this from a client component.
 *
 * QUOTA_TOKEN is deliberately NOT storable here — it guards the write routes, so
 * keeping it env-only stops a caller from rewriting the lock through the lock.
 */

export type SecretMeta = {
  key: string;
  /** Provider name for the config UI. */
  provider: string;
  /** One sentence: where the user gets this value. */
  hint: string;
};

export const SECRET_FIELDS: SecretMeta[] = [
  {
    key: "OPENAI_ADMIN_KEY",
    provider: "OpenAI",
    hint: "Admin key (not an sk- inference key) from platform.openai.com/settings/organization/admin-keys.",
  },
  {
    key: "ANTHROPIC_ADMIN_KEY",
    provider: "Claude API",
    hint: "Admin API key (sk-ant-admin…) from the Claude Console — organization admins only; a regular sk-ant- inference key will not work.",
  },
  {
    key: "MOONSHOT_API_KEY",
    provider: "Kimi",
    hint: "Kimi Code membership key (sk-kimi-…) from kimi.com/code/console. A non-code Open Platform key pasted here feeds the Kimi API card instead (legacy behavior).",
  },
  {
    key: "MOONSHOT_PLATFORM_KEY",
    provider: "Kimi API",
    hint: "Moonshot Open Platform key from platform.moonshot.ai — reports the prepaid balance in USD.",
  },
  {
    key: "OPENCODE_API_KEY",
    provider: "OpenCode Go",
    hint: "OpenCode Go plan key (oc_sk_…) from opencode.ai/auth — reads the 5-hour, weekly, and monthly meters.",
  },
  {
    key: "ZAI_API_KEY",
    provider: "Z.AI",
    hint: "Coding-plan API key from the Z.ai console.",
  },
  {
    key: "XAI_MANAGEMENT_KEY",
    provider: "Grok",
    hint: "Management key (xai-token-…) from console.x.ai — the inference key will not work.",
  },
  {
    key: "XAI_TEAM_ID",
    provider: "Grok",
    hint: "Team id from the console.x.ai URL, paired with the management key.",
  },
  {
    key: "CURSOR_COOKIE",
    provider: "Cursor",
    hint: "WorkosCursorSessionToken cookie copied from a signed-in cursor.com browser session.",
  },
  {
    key: "CURSOR_USER_ID",
    provider: "Cursor",
    hint: "Only needed when the cookie has no user_… prefix to derive the id from.",
  },
  {
    key: "OLLAMA_API_KEY",
    provider: "Ollama Cloud",
    hint: "API key from ollama.com/settings/keys.",
  },
  {
    key: "ELEVENLABS_API_KEY",
    provider: "ElevenLabs",
    hint: "API key from elevenlabs.io/app/developers/api-keys. If you restrict the key, allow read access to User; it needs nothing else.",
  },
  {
    key: "COPILOT_USAGE_TOKEN",
    provider: "GitHub Copilot",
    hint: "Fine-grained token from github.com/settings/personal-access-tokens with one account permission: Plan, read-only.",
  },
  {
    key: "OPENROUTER_API_KEY",
    provider: "OpenRouter",
    hint: "API key from openrouter.ai/settings/keys. Organization accounts need a management key.",
  },
  {
    key: "DEEPSEEK_API_KEY",
    provider: "DeepSeek",
    hint: "API key from platform.deepseek.com/api_keys.",
  },
  {
    key: "WEBHOOK_URL",
    provider: "Alerts",
    hint: "Where alerts are sent: a Discord webhook, a Slack incoming webhook, an ntfy topic, or any address that accepts a JSON POST. For your own ntfy server, start the address with ntfy:// (or ntfys:// for https).",
  },
  {
    key: "WEBHOOK_URL_2",
    provider: "Alerts",
    hint: "A second webhook address. Every alert goes to all of them.",
  },
  {
    key: "WEBHOOK_URL_3",
    provider: "Alerts",
    hint: "A third webhook address.",
  },
  {
    key: "TELEGRAM_BOT_TOKEN",
    provider: "Alerts",
    hint: "Bot token from @BotFather in Telegram. Needs the chat ID as well.",
  },
  {
    key: "TELEGRAM_CHAT_ID",
    provider: "Alerts",
    hint: "The chat the bot writes to: a number, or @name for a channel. Send your bot a message first, or it may not write to you.",
  },
  {
    key: "CLAUDE_USAGE",
    provider: "Claude",
    hint: "Set to 1 to opt in to reading the Claude Code login already on this machine (no key to paste).",
  },
  {
    key: "CODEX_USAGE",
    provider: "Codex",
    hint: "Set to 1 to opt in to reading the Codex CLI login already on this machine (no key to paste).",
  },
  {
    key: "GROK_USAGE",
    provider: "SuperGrok",
    hint: "Set to 1 to opt in to reading the Grok CLI login already on this machine (run `grok login`; no key to paste). Shows the SuperGrok/X Premium weekly usage pool.",
  },
  {
    key: "ANTIGRAVITY_USAGE",
    provider: "Antigravity",
    hint: "Set to 1 to opt in to running the agy CLI's /usage command on the server host (agy must be installed and signed in there; no key to paste). Shows the Gemini and partner-model pools' 5-hour and weekly limits. Set AGY_BIN in the environment to the absolute path of agy (agy.exe on Windows) if it is not found.",
  },
];

/** On/off opt-ins rather than credentials: only the literal "1" turns their collector on. */
export const FLAG_SECRET_KEYS: readonly string[] = ["CLAUDE_USAGE", "CODEX_USAGE", "GROK_USAGE", "ANTIGRAVITY_USAGE"];

export function isFlagSecret(key: string): boolean {
  return FLAG_SECRET_KEYS.includes(key);
}

export const SECRET_KEYS = SECRET_FIELDS.map((field) => field.key);

export type SecretName = (typeof SECRET_FIELDS)[number]["key"];

export type SecretRecord = Record<string, string>;

export type SecretStatus = {
  set: boolean;
  /** Masked tail, e.g. "····a1b2"; empty when unset. */
  hint: string;
  /** Where the value came from — env wins, and cannot be edited from the UI. */
  source: "env" | "file" | "none";
};

export function isSecretName(name: string): boolean {
  return SECRET_KEYS.includes(name);
}

const DEFAULT_DATA_DIR = path.join(process.cwd(), "data");

function dataDir(): string {
  return process.env.STORE_DIR || DEFAULT_DATA_DIR;
}

function secretsPath(): string {
  return path.join(dataDir(), "secrets.json");
}

/** "····" plus the last four characters; short values are masked whole. */
export function maskSecret(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return "";
  if (trimmed.length <= 4) return "·".repeat(4);
  return `····${trimmed.slice(-4)}`;
}

/** The known credentials in a secrets.json text, or null when the text is damaged. */
function parseSecrets(raw: string): SecretRecord | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const out: SecretRecord = {};
  for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
    if (typeof value === "string" && value.trim() && isSecretName(key)) out[key] = value.trim();
  }
  return out;
}

/** For readers: a missing, damaged or unreadable file just means no stored credentials right now. */
export async function readSecrets(): Promise<SecretRecord> {
  try {
    return parseSecrets(await readFile(secretsPath(), "utf8")) ?? {};
  } catch {
    return {};
  }
}

/**
 * For a save, which replaces the whole file: treating an unreadable file as empty would delete every other key.
 * A damaged file is copied aside first; a read that fails (locked, permissions, disk error) throws, and nothing
 * is written.
 */
async function readSecretsForUpdate(): Promise<SecretRecord> {
  let raw: string;
  try {
    raw = await readFile(secretsPath(), "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === "ENOENT") return {};
    throw err;
  }
  const parsed = parseSecrets(raw);
  if (parsed) return parsed;
  const backup = `${secretsPath()}.corrupt-${Date.now()}`;
  await writeFile(backup, raw, { mode: 0o600 });
  console.error(`secrets.json was damaged — saved the old file to ${backup}`);
  return {};
}

async function persist(secrets: SecretRecord) {
  await mkdir(dataDir(), { recursive: true });
  const tmpPath = `${secretsPath()}.tmp`;
  await writeFile(tmpPath, JSON.stringify(secrets, null, 2), { mode: 0o600 });
  await rename(tmpPath, secretsPath());
}

/** Serialize writes like writeStore so concurrent patches cannot clobber each other. */
let chain = Promise.resolve();

function enqueue<T>(op: () => Promise<T>): Promise<T> {
  const result = chain.then(op, op);
  chain = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}

/**
 * Flag keys are opt-ins, not credentials — the collector only honors the
 * literal "1". Common truthy spellings normalize to it; anything else is off.
 */
function normalizeSecretValue(key: string, trimmed: string): string {
  if (!isFlagSecret(key)) return trimmed;
  return ["1", "true", "yes", "on"].includes(trimmed.toLowerCase()) ? "1" : "";
}

/**
 * Merges a patch into secrets.json. An empty (or whitespace) value deletes the key.
 * Unknown names are rejected by the caller; they are ignored here as a second guard.
 */
export function writeSecrets(patch: Record<string, string>): Promise<SecretRecord> {
  return enqueue(async () => {
    const current = await readSecretsForUpdate();
    for (const [key, value] of Object.entries(patch)) {
      if (!isSecretName(key)) continue;
      const trimmed = normalizeSecretValue(key, typeof value === "string" ? value.trim() : "");
      if (trimmed) current[key] = trimmed;
      else delete current[key];
    }
    await persist(current);
    return current;
  });
}

/** Resolves a credential: process.env first, then secrets.json. */
export async function credential(name: string, snapshot?: SecretRecord): Promise<string | undefined> {
  const fromEnv = process.env[name]?.trim();
  if (fromEnv) {
    // Env flags skip writeSecrets normalization — apply the same truthy → "1" here.
    if (isFlagSecret(name)) {
      const normalized = normalizeSecretValue(name, fromEnv);
      return normalized || undefined;
    }
    return fromEnv;
  }
  const stored = (snapshot ?? await readSecrets())[name]?.trim();
  return stored ? stored : undefined;
}

/** Masked status for every allowlisted field — never the values themselves. */
export async function secretStatuses(): Promise<Record<string, SecretStatus>> {
  const stored = await readSecrets();
  const out: Record<string, SecretStatus> = {};
  for (const key of SECRET_KEYS) {
    const fromEnv = process.env[key]?.trim();
    const raw = fromEnv || stored[key];
    // Flags: same truthy normalization as credential()/writeSecrets so the UI
    // matches whether the collector would actually turn on.
    const value = raw && isFlagSecret(key) ? normalizeSecretValue(key, raw) || undefined : raw;
    const set = Boolean(value);
    out[key] = {
      set,
      hint: value ? maskSecret(value) : "",
      source: fromEnv ? "env" : stored[key] ? "file" : "none",
    };
  }
  return out;
}
