import { PROVIDER_ACCESS } from "@/lib/collectors/health";
import type { FeedSource, FixStep } from "@/lib/types";

/** On/off opt-ins rendered as toggles, not password fields; mirrors FLAG_SECRET_KEYS on the server. */
export const FLAG_SECRET_KEYS = ["CLAUDE_USAGE", "CODEX_USAGE", "GROK_USAGE", "ANTIGRAVITY_USAGE"];

/** Sources a restore can bring back; mirrors DEFAULT_FEEDS on the server. */
export const RESTORABLE_SOURCES = [
  "openai",
  "anthropic",
  "claude",
  "claude-fable",
  "codex",
  "opencode",
  "kimi",
  "kimi-api",
  "zai",
  "grok",
  "grok-sub",
  "cursor",
  "antigravity",
  "antigravity-3p",
  "ollama",
  "elevenlabs",
  "copilot",
  "openrouter",
  "deepseek",
] as const;

/** feed.source → the `provider` string used by SECRET_FIELDS, so keys render inside their feed. */
export const SOURCE_PROVIDER: Record<string, string> = {
  openai: "OpenAI",
  anthropic: "Claude API",
  claude: "Claude",
  "claude-fable": "Claude",
  codex: "Codex",
  opencode: "OpenCode Go",
  kimi: "Kimi",
  "kimi-api": "Kimi API",
  zai: "Z.AI",
  grok: "Grok",
  "grok-sub": "SuperGrok",
  cursor: "Cursor",
  antigravity: "Antigravity",
  "antigravity-3p": "Antigravity",
  ollama: "Ollama Cloud",
  elevenlabs: "ElevenLabs",
  copilot: "GitHub Copilot",
  openrouter: "OpenRouter",
  deepseek: "DeepSeek",
};

/** "How this works" per collector, shown with each feed. */
export const PROVIDER_NOTES: Record<string, string> = {
  openai:
    "Asks OpenAI's published costs API what your organization spent today and this month. This is API spend, not a ChatGPT plan.",
  anthropic:
    "Asks Anthropic's published cost report what your organization spent today and this month. This is API spend, not a Claude plan.",
  claude:
    "Uses the login that Claude Code saved on the server to read your plan's 5-hour and weekly limits. A plan without a 5-hour limit shows the weekly one only. The login is only read, never changed.",
  "claude-fable":
    "Fable has a weekly limit of its own inside the Claude plan. It comes with the same answer as the Claude feed, so it uses the same login and switch.",
  codex:
    "Uses the login that Codex saved on the server to read your ChatGPT plan's Codex limits. The login is only read, never renewed: run codex there once if it expires.",
  opencode: "Uses your OpenCode Go key to read the plan's 5-hour, weekly and monthly limits.",
  kimi: "Uses your Kimi Code key to read the plan's 5-hour and weekly limits.",
  "kimi-api": "Asks Moonshot's published balance API for the prepaid dollars left, shown against your budget.",
  zai: "Uses your Z.ai key to read the coding plan's limits.",
  grok: "Asks xAI's published management API for your team's prepaid balance, shown against your budget.",
  "grok-sub":
    "Uses the login that the Grok command saved on the server to read the weekly limit that SuperGrok and X Premium share. The login is only read, never renewed.",
  cursor: "Uses your browser's Cursor session to read how much of the plan's included use is gone this billing month.",
  antigravity:
    "Runs Google's own agy command and reads its answer to /usage: the 5-hour and weekly limits of the Gemini models. It never reads agy's login or calls Google itself. If a run is not a clean, free /usage answer, it pauses until you say so. Tested with agy 1.5.13.",
  "antigravity-3p":
    "The limits of Antigravity's Claude and GPT models. They come from the same agy run as the Gemini limits, so one switch covers both.",
  ollama:
    "Asks Ollama's published balance API how much of your plan's monthly credit is left. Older plans report a session and a weekly limit instead. Credits you bought separately are named in the status, not in the meter. Models you run yourself are not counted.",
  elevenlabs:
    "Asks ElevenLabs' published subscription API how many of your plan's credits are used and when they refill. With usage-based billing on, it can pass 100%.",
  copilot:
    "Asks GitHub's published billing API for the dollar value of the Copilot credits you used this month. GitHub does not report your allowance, so set the budget to match your plan: $15 for Pro, $70 for Pro+, $200 for Max. If you are still on an older yearly plan with premium requests, use $12 for Pro or $60 for Pro+.",
  openrouter: "Asks OpenRouter's published credits API what you bought and what you spent, and shows the dollars left against your budget.",
  deepseek:
    "Asks DeepSeek's published balance API for the dollars left, shown against your budget. Accounts that hold yuan are not shown, because the screens can only show US dollars.",
};

export type ProviderField = {
  /** A name from SECRET_FIELDS. */
  key: string;
  label: string;
  placeholder?: string;
  hint?: string;
  optional?: boolean;
  /** Not a secret: typed in the open. */
  open?: boolean;
};

/** What the gallery and the guided setup say about one provider. One guide may turn on several feeds. */
export type ProviderGuide = {
  key: string;
  name: string;
  group: "plan" | "spend";
  /** The feeds it turns on. Test checks the first. */
  sources: [FeedSource, ...FeedSource[]];
  /** What you will see, in one sentence. */
  shows: string;
  /** A few words for the gallery tile. */
  brief: string;
  /** Other words people search for. */
  search: string;
  /** "key": paste something. "login": read a login the server already has. "agy": its own section. */
  access: "key" | "login" | "agy";
  /** On/off switch, for login and agy. */
  flag?: string;
  fields: ProviderField[];
  steps: FixStep[];
  /** Must be true before it can work. */
  needs?: string;
  /** An undocumented way in: what it is, in one sentence. */
  unofficial?: string;
  /** Built from the vendor's documentation and never run against a real account. */
  untested?: boolean;
};

const site = (source: FeedSource): Pick<FixStep, "href" | "linkLabel"> => {
  const access = PROVIDER_ACCESS[source];
  return access?.kind === "key" ? { href: access.url, linkLabel: `Open ${access.site}` } : {};
};
const COPY_ONCE = "Copy it now: it is shown only once.";
const OWN_KEY = "Uses your own key, but on an address the vendor does not document.";
const CLI_LOGIN = "Uses the login that the vendor's own command saved, on an address the vendor does not document.";

export const PROVIDER_GUIDES: readonly ProviderGuide[] = [
  {
    key: "claude",
    name: "Claude",
    group: "plan",
    sources: ["claude", "claude-fable"],
    brief: "Weekly and 5-hour limits",
    shows: "How much of your Claude plan's weekly limit is used, the 5-hour limit if your plan has one, and Fable's own weekly limit as a second feed.",
    search: "anthropic pro max claude code fable opus sonnet",
    access: "login",
    flag: "CLAUDE_USAGE",
    fields: [],
    steps: [
      { text: "Install Claude Code on the computer that runs this server, if it is not there yet." },
      { text: "Sign in there with the account that has the plan:", command: "claude auth login" },
      { text: "Turn on the switch below." },
    ],
    unofficial: CLI_LOGIN,
  },
  {
    key: "codex",
    name: "Codex",
    group: "plan",
    sources: ["codex"],
    brief: "Weekly and 5-hour limits",
    shows: "How much of your ChatGPT plan's Codex limits is used. Some plans report a weekly limit only.",
    search: "openai chatgpt plus pro gpt",
    access: "login",
    flag: "CODEX_USAGE",
    fields: [],
    steps: [
      { text: "Install Codex on the computer that runs this server, if it is not there yet." },
      { text: "Sign in there with ChatGPT:", command: "codex login" },
      { text: "Turn on the switch below." },
    ],
    unofficial: CLI_LOGIN,
  },
  {
    key: "antigravity",
    name: "Antigravity",
    group: "plan",
    sources: ["antigravity", "antigravity-3p"],
    brief: "Gemini and partner model limits",
    shows: "The 5-hour and weekly limits of Antigravity's Gemini models, and of its Claude and GPT models as a second feed.",
    search: "google gemini agy ai pro ultra partner",
    access: "agy",
    flag: "ANTIGRAVITY_USAGE",
    fields: [],
    steps: [],
    unofficial: "Runs Google's own agy command. The command is official, but the form of its answer is not documented.",
  },
  {
    key: "grok-sub",
    name: "SuperGrok",
    group: "plan",
    sources: ["grok-sub"],
    brief: "Weekly limit",
    shows: "How much of the weekly limit that SuperGrok and X Premium share is used.",
    search: "grok xai x premium twitter",
    access: "login",
    flag: "GROK_USAGE",
    fields: [],
    steps: [
      { text: "Install the Grok command on the computer that runs this server, if it is not there yet." },
      { text: "Sign in there with the account that has the plan:", command: "grok login" },
      { text: "Turn on the switch below." },
    ],
    unofficial: CLI_LOGIN,
  },
  {
    key: "cursor",
    name: "Cursor",
    group: "plan",
    sources: ["cursor"],
    brief: "Included use this month",
    shows: "How much of the use included in your Cursor plan is gone this billing month.",
    search: "anysphere editor",
    access: "key",
    fields: [
      { key: "CURSOR_COOKIE", label: "Session cookie", placeholder: "user_…" },
      {
        key: "CURSOR_USER_ID",
        label: "User ID",
        placeholder: "user_…",
        optional: true,
        open: true,
        hint: "Only if the cookie does not start with user_.",
      },
    ],
    steps: [
      { text: "Sign in to Cursor in your browser, on a computer.", ...site("cursor") },
      { text: "Open the browser's developer tools (F12), then Application or Storage, then Cookies, then cursor.com." },
      { text: "Copy the value of WorkosCursorSessionToken." },
    ],
    needs: "The cookie signs in as you, so treat it like a password. It stops working when that browser session ends.",
    unofficial: "Uses your browser session on the address that Cursor's own dashboard reads. It is not a documented API.",
  },
  {
    key: "copilot",
    name: "GitHub Copilot",
    group: "plan",
    sources: ["copilot"],
    brief: "Credits used this month",
    shows: "The dollar value of the Copilot credits you used this month, against a budget you set to your plan's allowance.",
    search: "microsoft vscode",
    access: "key",
    fields: [{ key: "COPILOT_USAGE_TOKEN", label: "Fine-grained token", placeholder: "github_pat_…" }],
    steps: [
      { text: "Open GitHub's token settings and create a fine-grained token.", ...site("copilot") },
      { text: "Under account permissions, set Plan to read-only. It needs nothing else." },
      { text: `Create the token. ${COPY_ONCE}` },
    ],
    needs: "It only covers a Copilot plan you pay for yourself, not a seat from an organization.",
    untested: true,
  },
  {
    key: "opencode",
    name: "OpenCode Go",
    group: "plan",
    sources: ["opencode"],
    brief: "5-hour, weekly and monthly limits",
    shows: "How much of your OpenCode Go plan's 5-hour, weekly and monthly limits is used.",
    search: "zen sst",
    access: "key",
    fields: [{ key: "OPENCODE_API_KEY", label: "Plan key", placeholder: "oc_sk_…" }],
    steps: [
      { text: "Sign in to OpenCode with the account that has the Go plan.", ...site("opencode") },
      { text: "Copy your plan key, or create one. It starts with oc_sk_." },
    ],
    unofficial: OWN_KEY,
  },
  {
    key: "kimi",
    name: "Kimi Code",
    group: "plan",
    sources: ["kimi"],
    brief: "Weekly and 5-hour limits",
    shows: "How much of your Kimi Code plan's 5-hour and weekly limits is used.",
    search: "moonshot membership",
    access: "key",
    fields: [{ key: "MOONSHOT_API_KEY", label: "Kimi Code key", placeholder: "sk-kimi-…" }],
    steps: [
      { text: "Sign in to the Kimi Code console with the account that has the plan.", ...site("kimi") },
      { text: `Create a key. ${COPY_ONCE} It starts with sk-kimi-.` },
    ],
    needs: "Kimi's help says that using its key in tools it does not list may restrict your benefits. This app only reads your limits with it.",
    unofficial: OWN_KEY,
  },
  {
    key: "zai",
    name: "Z.ai",
    group: "plan",
    sources: ["zai"],
    brief: "Coding plan limits",
    shows: "How much of your GLM coding plan's limits is used.",
    search: "glm zhipu bigmodel",
    access: "key",
    fields: [{ key: "ZAI_API_KEY", label: "Key" }],
    steps: [
      { text: "Sign in to Z.ai with the account that has the coding plan.", ...site("zai") },
      { text: "Create a key and copy it." },
    ],
    unofficial: OWN_KEY,
  },
  {
    key: "ollama",
    name: "Ollama Cloud",
    group: "plan",
    sources: ["ollama"],
    brief: "Monthly credits",
    shows: "How much of your Ollama plan's monthly credit is used. Models you run yourself are not counted.",
    search: "local llama",
    access: "key",
    fields: [{ key: "OLLAMA_API_KEY", label: "Key" }],
    steps: [
      { text: "Sign in to Ollama and open your keys.", ...site("ollama") },
      { text: "Create a key and copy it." },
    ],
    untested: true,
  },
  {
    key: "elevenlabs",
    name: "ElevenLabs",
    group: "plan",
    sources: ["elevenlabs"],
    brief: "Credits until the next refill",
    shows: "How many of your ElevenLabs plan's credits are used, and when they refill.",
    search: "voice speech tts audio",
    access: "key",
    fields: [{ key: "ELEVENLABS_API_KEY", label: "Key", placeholder: "sk_…" }],
    steps: [
      { text: "Sign in to ElevenLabs and open your API keys.", ...site("elevenlabs") },
      { text: "Create a key. If you restrict it, allow read access to User. It needs nothing else." },
      { text: "Copy the key." },
    ],
    untested: true,
  },
  {
    key: "openai",
    name: "OpenAI API",
    group: "spend",
    sources: ["openai"],
    brief: "Dollars spent today and this month",
    shows: "What your OpenAI organization spent today and this month, against a budget you set. For a ChatGPT plan, add Codex instead.",
    search: "gpt chatgpt cost billing",
    access: "key",
    fields: [{ key: "OPENAI_ADMIN_KEY", label: "Admin key", placeholder: "sk-admin-…" }],
    steps: [
      { text: "Open the admin keys page. Only an owner of the organization can use it.", ...site("openai") },
      { text: "Create an admin key that may read usage. An ordinary key, for calling models, does not work here." },
      { text: COPY_ONCE },
    ],
  },
  {
    key: "anthropic",
    name: "Claude API",
    group: "spend",
    sources: ["anthropic"],
    brief: "Dollars spent today and this month",
    shows: "What your Anthropic organization spent today and this month, against a budget you set. For a Claude plan, add Claude instead.",
    search: "anthropic console cost billing",
    access: "key",
    fields: [{ key: "ANTHROPIC_ADMIN_KEY", label: "Admin key", placeholder: "sk-ant-admin…" }],
    steps: [
      { text: "Open the admin keys page in the Claude Console. Only an admin of the organization can use it.", ...site("anthropic") },
      { text: "Create an admin key. An ordinary key, for calling models, does not work here." },
      { text: COPY_ONCE },
    ],
    needs: "Anthropic does not offer admin keys to individual accounts. Set up an organization in the Console first.",
  },
  {
    key: "openrouter",
    name: "OpenRouter",
    group: "spend",
    sources: ["openrouter"],
    brief: "Prepaid credit left",
    shows: "How many dollars of prepaid credit are left, against a budget you set.",
    search: "credits balance router",
    access: "key",
    fields: [{ key: "OPENROUTER_API_KEY", label: "Key", placeholder: "sk-or-…" }],
    steps: [
      { text: "Sign in to OpenRouter and open your keys.", ...site("openrouter") },
      { text: "Create a key and copy it. An organization account needs a management key." },
    ],
    untested: true,
  },
  {
    key: "grok",
    name: "Grok API",
    group: "spend",
    sources: ["grok"],
    brief: "Prepaid credit left",
    shows: "How many dollars of prepaid xAI credit are left, against a budget you set.",
    search: "xai balance credits",
    access: "key",
    fields: [
      { key: "XAI_MANAGEMENT_KEY", label: "Management key", placeholder: "xai-token-…" },
      { key: "XAI_TEAM_ID", label: "Team ID", open: true, hint: "You can paste the whole address of the team's page." },
    ],
    steps: [
      { text: "Open the xAI console, then Settings, then Management Keys.", ...site("grok") },
      { text: `Create a management key. ${COPY_ONCE} An ordinary key, for calling models, does not work here.` },
      { text: "Copy the team ID from the team's settings page, or from its web address." },
    ],
  },
  {
    key: "kimi-api",
    name: "Kimi API",
    group: "spend",
    sources: ["kimi-api"],
    brief: "Prepaid credit left",
    shows: "How many prepaid dollars are left on the Moonshot Open Platform, against a budget you set.",
    search: "moonshot balance credits",
    access: "key",
    fields: [{ key: "MOONSHOT_PLATFORM_KEY", label: "Open Platform key", placeholder: "sk-…" }],
    steps: [
      { text: "Sign in to the Moonshot Open Platform and open your keys.", ...site("kimi-api") },
      { text: `Create a key. ${COPY_ONCE}` },
    ],
  },
  {
    key: "deepseek",
    name: "DeepSeek",
    group: "spend",
    sources: ["deepseek"],
    brief: "Prepaid credit left",
    shows: "How many prepaid dollars are left, against a budget you set. Accounts that hold yuan cannot be shown.",
    search: "balance credits",
    access: "key",
    fields: [{ key: "DEEPSEEK_API_KEY", label: "Key", placeholder: "sk-…" }],
    steps: [
      { text: "Sign in to DeepSeek and open your keys.", ...site("deepseek") },
      { text: `Create a key. ${COPY_ONCE}` },
    ],
    untested: true,
  },
];

export const guideFor = (source: string): ProviderGuide | undefined =>
  PROVIDER_GUIDES.find((guide) => (guide.sources as string[]).includes(source));

/** Every word typed must be found somewhere in the name, the description or the search words. */
export function matchesSearch(query: string, ...texts: string[]): boolean {
  const haystack = texts.join(" ").toLowerCase();
  return query.toLowerCase().split(/\s+/).every((word) => haystack.includes(word));
}
