import type { FeedSource } from "@/lib/types";

/**
 * Where each provider's numbers come from, in plain words. Keyed by source, so a
 * new provider fails the type check until it is described here. The longer
 * version is docs/providers.md.
 */
export type GuideProvider = {
  name: string;
  /** "published": the provider documents this way of reading usage. */
  access: "published" | "unofficial";
  shows: string;
  /** What to set up, as a noun phrase. */
  needs: string;
  /** Built from the provider's documentation, never tried with a real account. */
  untested?: true;
};

export const GUIDE_PROVIDERS: Record<Exclude<FeedSource, "manual">, GuideProvider> = {
  claude: { name: "Claude", access: "unofficial", shows: "Weekly limit, and the 5-hour limit if your plan has one", needs: "Claude Code signed in on the server" },
  "claude-fable": { name: "Claude Fable", access: "unofficial", shows: "The Fable model’s own weekly limit", needs: "The same sign-in as Claude" },
  codex: { name: "Codex", access: "unofficial", shows: "The 5-hour and weekly limits your ChatGPT plan reports", needs: "Codex signed in on the server" },
  "grok-sub": { name: "SuperGrok", access: "unofficial", shows: "The shared weekly limit", needs: "Grok’s command-line tool signed in on the server" },
  antigravity: { name: "Antigravity Gemini", access: "unofficial", shows: "5-hour and weekly limits of the Gemini models", needs: "agy signed in, on the server or another computer" },
  "antigravity-3p": { name: "Antigravity partner models", access: "unofficial", shows: "5-hour and weekly limits of the Claude and GPT models", needs: "The same set-up as Antigravity Gemini" },
  cursor: { name: "Cursor", access: "unofficial", shows: "Included usage this billing month", needs: "A sign-in cookie copied from cursor.com" },
  kimi: { name: "Kimi Code", access: "unofficial", shows: "5-hour and weekly limits", needs: "A Kimi Code key (sk-kimi-…)" },
  zai: { name: "Z.ai Coding", access: "unofficial", shows: "5-hour and weekly limits", needs: "A Z.ai key" },
  opencode: { name: "OpenCode Go", access: "unofficial", shows: "5-hour, weekly and monthly limits, with separate daily budgets for the weekly and monthly meters", needs: "An OpenCode Go key (oc_sk_…)" },
  openai: { name: "OpenAI API", access: "published", shows: "Dollars spent this month", needs: "An admin key" },
  anthropic: { name: "Claude API", access: "published", shows: "Dollars spent today and this month", needs: "An admin key" },
  "kimi-api": { name: "Kimi API", access: "published", shows: "Prepaid balance", needs: "A Moonshot platform key" },
  grok: { name: "Grok API", access: "published", shows: "Prepaid balance", needs: "A management key and the team ID" },
  ollama: { name: "Ollama Cloud", access: "published", shows: "Monthly plan credit used", needs: "A key", untested: true },
  elevenlabs: { name: "ElevenLabs", access: "published", shows: "Plan credits used", needs: "A key that may read User", untested: true },
  copilot: { name: "GitHub Copilot", access: "published", shows: "Dollars of credit used this month", needs: "A token that may read Plan", untested: true },
  openrouter: { name: "OpenRouter", access: "published", shows: "Prepaid credits", needs: "A key", untested: true },
  deepseek: { name: "DeepSeek", access: "published", shows: "Prepaid balance in US dollars", needs: "A key", untested: true },
};

export const PROVIDER_ROWS = (Object.entries(GUIDE_PROVIDERS) as [keyof typeof GUIDE_PROVIDERS, GuideProvider][]).map(([source, p]) => ({ source, ...p }));
