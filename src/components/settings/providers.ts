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

/** "How this feed gets data" per collector — shown on each provider card. */
export const PROVIDER_NOTES: Record<string, string> = {
  openai:
    "Polls the OpenAI Admin costs API for organization spend this month and today. Needs an admin key, not an sk- inference key.",
  anthropic:
    "Polls the Anthropic organization cost report (api.anthropic.com/v1/organizations/cost_report) for API spend this month and today. This is API-org dollars — not your Claude subscription plan.",
  claude:
    "Reads the Claude Code OAuth login already on this machine (opt-in via CLAUDE_USAGE=1) and reports the plan's 5-hour and weekly meters.",
  "claude-fable":
    "Reads the Fable model's own weekly limit from the same Claude usage payload (same CLAUDE_USAGE=1 opt-in and login as the Claude feed); the 5-hour meter appears too when the plan exposes one.",
  codex:
    "Reads the Codex CLI login already on this machine (opt-in via CODEX_USAGE=1) and reports the ChatGPT plan's Codex 5-hour and weekly meters. Never refreshes the token: run codex once if it expires.",
  opencode:
    "Polls opencode.ai/zen/go/v1/usage with your OpenCode Go plan key (oc_sk_…) for the 5-hour, weekly, and monthly percent meters the opencode.ai/auth console shows.",
  kimi:
    "Polls the Kimi Code usage API with an sk-kimi- membership key for the plan's 5-hour and weekly percent meters.",
  "kimi-api":
    "Polls the Moonshot Open Platform balance API (api.moonshot.ai/v1/users/me/balance) and shows the prepaid dollars left against your budget line.",
  zai: "Polls the Z.ai coding-plan usage API for the plan percent meters.",
  grok:
    "Polls the xAI management API for the team's prepaid balance and shows the dollars left against your budget line.",
  "grok-sub":
    "Reads the Grok CLI login already on this machine (opt-in via GROK_USAGE=1; run `grok login`) and reports the SuperGrok/X Premium shared weekly usage pool from cli-chat-proxy.grok.com/v1/billing.",
  cursor:
    "Polls cursor.com/api/usage-summary with your session cookie for the plan's included-usage percent.",
  antigravity:
    "Runs the official agy CLI's /usage command on the server host (opt-in via ANTIGRAVITY_USAGE=1; agy must be installed and signed in there, tested with 1.5.13) and reports the Gemini models pool's 5-hour and weekly limits and when they reset. Never reads agy's login or calls Google directly; the JSON shape is undocumented. Pauses itself if a run is not a clean zero-cost /usage result.",
  "antigravity-3p":
    "The partner-models pool (Antigravity's Claude and GPT models) from the same agy /usage run (same ANTIGRAVITY_USAGE=1 opt-in): 5-hour and weekly limits and their resets.",
  ollama:
    "Asks Ollama's published balance API how much of your plan's included monthly credit is left. Older plans report a session and a weekly limit instead. Credits you bought separately are listed in the status, not in the meter. Local models are not counted.",
  elevenlabs:
    "Asks ElevenLabs' published subscription API how many of your plan's credits are used and when they refill. With usage-based billing on, it can pass 100%.",
  copilot:
    "Asks GitHub's published billing API for the dollar value of the Copilot credits you used this month. GitHub does not report your allowance, so set the budget to match your plan: $15 for Pro, $70 for Pro+, $200 for Max. If you are still on an older yearly plan with premium requests, use $12 for Pro or $60 for Pro+. It only covers a plan you pay for yourself, not a seat from an organization.",
  openrouter:
    "Asks OpenRouter's published credits API for what you bought and what you spent, and shows the dollars left against your budget line.",
  deepseek:
    "Asks DeepSeek's published balance API for the dollars left, shown against your budget line. Accounts that hold yuan are not metered, because the screens can only show US dollars.",
};
