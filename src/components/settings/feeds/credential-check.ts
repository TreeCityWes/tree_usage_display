/**
 * Checks a pasted credential before it is sent anywhere: strips what often comes
 * along with it, and recognises a key that belongs somewhere else. Vendors change
 * their formats, so nothing here refuses a value; it only says what looks wrong.
 */

export type CredentialCheck = {
  /** The value to save. */
  value: string;
  /** Something was stripped from what was pasted. */
  cleaned: boolean;
  /** "wrong": recognised as something else. "unsure": not the usual shape. "ok": looks right, or nothing is known about it. */
  verdict: "empty" | "ok" | "unsure" | "wrong";
  /** What is wrong and what to do. Never contains the value. */
  message?: string;
};

type Kind = { name: string; test: RegExp };

/** Most specific first: the first match names the value. */
const KINDS = {
  anthropicAdmin: { name: "an Anthropic admin key", test: /^sk-ant-admin/ },
  anthropicLogin: { name: "a Claude login token", test: /^sk-ant-(oat|ort|sid)/ },
  anthropicKey: { name: "an ordinary Anthropic key, for calling models", test: /^sk-ant-/ },
  openaiAdmin: { name: "an OpenAI admin key", test: /^sk-admin-/ },
  openaiKey: { name: "an ordinary OpenAI key, for calling models", test: /^sk-(proj|svcacct|None)-/ },
  kimiCode: { name: "a Kimi Code key", test: /^sk-kimi-/ },
  openrouter: { name: "an OpenRouter key", test: /^sk-or-/ },
  opencode: { name: "an OpenCode Go key", test: /^oc_sk_/ },
  xaiManagement: { name: "an xAI management key", test: /^xai-token-/ },
  xaiKey: { name: "an ordinary xAI key, for calling models", test: /^xai-/ },
  githubFine: { name: "a fine-grained GitHub token", test: /^github_pat_/ },
  githubClassic: { name: "a classic GitHub token", test: /^gh[opsur]_/ },
  cursorCookie: { name: "a Cursor session cookie", test: /^user_\w+(::|%3A%3A)/i },
  elevenlabs: { name: "an ElevenLabs key", test: /^sk_[0-9a-f]/ },
  plainSk: { name: "a key that starts with sk-", test: /^sk-/ },
} satisfies Record<string, Kind>;
type KindName = keyof typeof KINDS;

type Rule = {
  /** The kinds this field takes. */
  takes?: KindName[];
  /** Kinds that mean a particular mistake, with advice better than the general one. */
  advice?: Partial<Record<KindName, string>>;
  /** Shown when the value matches no known kind. */
  shape?: string;
  /** What the value looks like when it has no recognisable kind. */
  pattern?: RegExp;
  clean?: (value: string) => string;
};

const UUID = /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/i;

const RULES: Record<string, Rule> = {
  OPENAI_ADMIN_KEY: {
    takes: ["openaiAdmin"],
    advice: {
      openaiKey: "This is an ordinary OpenAI key, for calling models. It cannot read what you spent. Create an admin key instead.",
      plainSk: "This looks like an ordinary OpenAI key, for calling models. Admin keys start with sk-admin-.",
    },
    shape: "Admin keys start with sk-admin-.",
  },
  ANTHROPIC_ADMIN_KEY: {
    takes: ["anthropicAdmin"],
    advice: {
      anthropicKey: "This is an ordinary Anthropic key, for calling models. It cannot read what you spent. Create an admin key instead.",
      anthropicLogin: "This is a Claude login token. The Claude API needs an admin key from the Claude Console.",
    },
    shape: "Admin keys start with sk-ant-admin.",
  },
  MOONSHOT_API_KEY: {
    takes: ["kimiCode"],
    advice: { plainSk: "This looks like an Open Platform key, which has no plan limits. Add it as Kimi API instead, or create a Kimi Code key." },
    shape: "Kimi Code keys start with sk-kimi-.",
  },
  MOONSHOT_PLATFORM_KEY: {
    takes: ["plainSk"],
    advice: { kimiCode: "This is a Kimi Code key, for the coding plan. Add it as Kimi Code instead. The balance needs an Open Platform key." },
    shape: "Open Platform keys start with sk-.",
  },
  OPENCODE_API_KEY: { takes: ["opencode"], shape: "OpenCode Go keys start with oc_sk_." },
  ZAI_API_KEY: {},
  XAI_MANAGEMENT_KEY: {
    takes: ["xaiManagement"],
    advice: { xaiKey: "This is an ordinary xAI key, for calling models. The balance needs a management key, which starts with xai-token-." },
    shape: "Management keys start with xai-token-.",
  },
  XAI_TEAM_ID: {
    // The whole console address is easier to copy than the ID inside it.
    clean: (value) => (/^https?:|^console\.x\.ai/i.test(value) ? (UUID.exec(value)?.[0] ?? value) : value),
    pattern: new RegExp(`^${UUID.source}$`, "i"),
    shape: "A team ID is 32 letters and digits in five groups, such as 1a2b3c4d-….",
  },
  CURSOR_COOKIE: {
    takes: ["cursorCookie"],
    clean: (value) => {
      const named = /WorkosCursorSessionToken\s*[=:]\s*([^;\s]+)/i.exec(value);
      return named ? named[1] : value.replace(/;$/, "");
    },
    shape: "The cookie usually starts with user_. Without that part, the user ID below is needed too.",
  },
  CURSOR_USER_ID: { pattern: /^user_\w+$/, shape: "User IDs start with user_." },
  OLLAMA_API_KEY: {},
  ELEVENLABS_API_KEY: { takes: ["elevenlabs"] },
  COPILOT_USAGE_TOKEN: {
    takes: ["githubFine"],
    advice: { githubClassic: "This is a classic or app token. Create a fine-grained one with the Plan permission; it starts with github_pat_." },
    shape: "Fine-grained tokens start with github_pat_.",
  },
  OPENROUTER_API_KEY: { takes: ["openrouter"], shape: "OpenRouter keys start with sk-or-." },
  DEEPSEEK_API_KEY: { takes: ["plainSk"], shape: "DeepSeek keys start with sk-." },
};

/** Quotes, `Bearer `, `NAME=` and `export NAME=` come along when a value is copied from a file or a command. */
function strip(raw: string): string {
  let value = raw.trim();
  value = value.replace(/^(?:export\s+|set\s+|\$env:)?[A-Z][A-Z0-9_]{3,}\s*=\s*/, "");
  value = value.replace(/^(?:authorization:\s*)?bearer\s+/i, "");
  return value.replace(/^(["'`])([\s\S]*)\1$/, "$2").trim();
}

function kindOf(value: string): KindName | undefined {
  return (Object.keys(KINDS) as KindName[]).find((name) => KINDS[name].test.test(value));
}

export function checkCredential(field: string, raw: string): CredentialCheck {
  const rule = RULES[field] ?? {};
  const stripped = strip(raw);
  const value = rule.clean ? rule.clean(stripped) : stripped;
  const cleaned = value !== raw.trim();
  const say = (verdict: CredentialCheck["verdict"], message?: string): CredentialCheck => ({ value, cleaned, verdict, ...(message ? { message } : {}) });

  if (!value) return say("empty");
  if (/[…•·*]{2,}|\.{3}|…/.test(value)) return say("wrong", "This is the shortened version that the site shows in its list. Copy the whole value; if it is no longer shown, create a new one.");
  if (/\s/.test(value)) return say("wrong", "This has a space or a line break in it. Copy only the value.");
  if (/^https?:\/\//i.test(value)) return say("wrong", "This is a web address. Copy the value from that page instead.");

  const kind = kindOf(value);
  if (kind && rule.takes?.includes(kind)) return say("ok");
  if (kind && rule.advice?.[kind]) return say("wrong", rule.advice[kind]);
  // A bare "sk-" names no vendor, so it only counts where a rule mentions it.
  if (kind && kind !== "plainSk") return say("wrong", `This looks like ${KINDS[kind].name}. Check that you copied the right one.`);
  if (rule.pattern?.test(value)) return say("ok");
  return rule.shape ? say("unsure", `${rule.shape} Check that you copied the right one.`) : say("ok");
}
