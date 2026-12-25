# Providers

Every feed is optional and reads only your own account, with your own sign-in or key. Add them in Settings, Feeds. A feed that is not set up is left off every display.

Feeds come in two groups:

- **Subscriptions**: plans with a fixed price and usage limits. You see how much of each limit is used.
- **API**: accounts you pay by use. You see dollars spent, or a prepaid balance. This is a separate account from a chat or coding plan, even at the same company.

## Subscriptions

| Provider | What it shows | What it needs | Source |
| --- | --- | --- | --- |
| Claude | Weekly limit, and the 5-hour limit on plans that have one | Claude Code signed in on the server (`~/.claude/.credentials.json`), and `CLAUDE_USAGE=1` | Unofficial |
| Claude Fable | The Fable model's own weekly limit, and its 5-hour limit if the plan has one | Same as Claude: one request, two feeds | Unofficial |
| Codex | The 5-hour and weekly limits of your ChatGPT plan. Pro reports only the weekly one | Codex signed in with ChatGPT on the server (`~/.codex/auth.json`), and `CODEX_USAGE=1` | Unofficial |
| SuperGrok | The weekly limit shared by SuperGrok and X Premium | `grok login` done on the server (`~/.grok/auth.json`), and `GROK_USAGE=1` | Unofficial |
| Antigravity Gemini | 5-hour and weekly limits of the Gemini models | Google's `agy`, signed in on the server, and `ANTIGRAVITY_USAGE=1`; or [another computer](reporters.md) | Unofficial |
| Antigravity partner models | 5-hour and weekly limits of Antigravity's Claude and GPT models | Same as Antigravity Gemini: one run, two feeds | Unofficial |
| Cursor | Included usage in the current billing month | Your `WorkosCursorSessionToken` cookie from a signed-in browser at `cursor.com` (`CURSOR_COOKIE`). `CURSOR_USER_ID` only if the cookie has no `user_…::` at the start | Unofficial |
| Kimi Code | 5-hour and weekly limits | `sk-kimi-…` key from `kimi.com/code/console` (`MOONSHOT_API_KEY`) | Unofficial |
| Z.ai Coding | 5-hour and weekly limits of the GLM coding plan | Key from the Z.ai console (`ZAI_API_KEY`, or `GLM_API_KEY`) | Unofficial |
| OpenCode Go | 5-hour, weekly and monthly limits | `oc_sk_…` key from `opencode.ai/auth` (`OPENCODE_API_KEY`) | Unofficial |
| Ollama Cloud * | Monthly plan credit used. Older plans: a 5-hour and a weekly limit | Key from `ollama.com/settings/keys` (`OLLAMA_API_KEY`) | Published |
| ElevenLabs * | Plan credits used, and when they refill | Key from `elevenlabs.io/app/developers/api-keys` (`ELEVENLABS_API_KEY`). A restricted key needs read access to User | Published |
| GitHub Copilot * | Dollars of Copilot credit used this month, against a budget you set to your plan's allowance: $15 for Pro, $70 for Pro+, $200 for Max | Fine-grained token with the Plan account permission, read-only (`COPILOT_USAGE_TOKEN`). Only a plan you pay for yourself, not a seat from an organization | Published |

## API accounts

| Provider | What it shows | What it needs | Source |
| --- | --- | --- | --- |
| OpenAI API | Dollars spent this month | Admin key from `platform.openai.com/settings/organization/admin-keys` (`OPENAI_ADMIN_KEY`), not an ordinary `sk-` key. `OPENAI_ORG_ID` is optional and can only be set in the environment | Published |
| Claude API | Dollars spent today and this month | Admin key (`sk-ant-admin…`) from the Claude Console (`ANTHROPIC_ADMIN_KEY`) | Published |
| Kimi API | Prepaid balance | Key from `platform.moonshot.ai` (`MOONSHOT_PLATFORM_KEY`). An older key in `MOONSHOT_API_KEY` that does not start with `sk-kimi-` also works | Published |
| Grok API | Prepaid balance | Management key (`xai-token-…`) and team ID from `console.x.ai` (`XAI_MANAGEMENT_KEY`, `XAI_TEAM_ID`) | Published |
| OpenRouter * | Prepaid credits left | Key from `openrouter.ai/settings/keys` (`OPENROUTER_API_KEY`). Organizations need a management key | Published |
| DeepSeek * | Prepaid balance. Accounts that hold yuan are not shown | Key from `platform.deepseek.com/api_keys` (`DEEPSEEK_API_KEY`) | Published |

\* Built from the provider's documentation and not yet checked with a real account. Compare the first reading with the provider's own page.

Dollar feeds are shown against a **budget** you set for each feed. It sets what counts as 100%. It does not limit what you can spend.

You can also add **manual feeds** and send them numbers yourself with [`POST /api/ingest`](api.md#sending-numbers).

## Published sources

The provider documents these, so they should keep working: OpenAI organization costs, the Anthropic Admin cost report, the xAI management API, the Moonshot balance, the Ollama Cloud balance, the ElevenLabs subscription, GitHub billing usage, OpenRouter credits and the DeepSeek balance.

## Unofficial sources

The numbers are the provider's own, but nobody promised to keep this way of reading them.

- **Claude, Codex, SuperGrok** use the sign-in that the provider's own command-line tool saved. The server never renews it. When it expires, start `claude` or `codex` once, or run `grok login`. The new sign-in is noticed by itself.
- **Cursor** uses the cookie of your signed-in browser. When it expires, copy a new one.
- **Kimi Code, Z.ai, OpenCode Go** use your key on an address the provider does not document.
- **Antigravity** runs the official `agy` program's `/usage` command and reads its answer, whose format is not documented. See [below](#how-antigravity-is-read).

All of them:

- can change or break without notice,
- read usage of your own account only, and change nothing there,
- are provided as they are.

If one stops working, look for an update of this project before you worry about your account.

There is no feed for the ChatGPT website or Gemini in Workspace. Neither offers a way to read remaining usage without automating a signed-in browser, which this project does not do.

## How Antigravity is read

The server runs `agy -p /usage --output-format json`. It was tested with agy 1.5.13.

- `agy` must be installed and signed in on that computer. If it is not found, set `AGY_BIN` to its full path. On Windows that must be `agy.exe`, not a `.cmd` file.
- It runs without a shell or input, in an empty folder, and without the server's other keys. The server never reads agy's sign-in and never calls Google itself.
- A reading counts only if it is a clean usage report with zero turns and zero tokens. Anything else, such as an error or an unknown format, **pauses** the feed. So a faulty agy version can cost at most one turn each time.
- To start again, choose **Try again** in Settings, Feeds, switch the feed's collection off and on, or restart the server.
- Limits for a single model are not shown.
- Do not test the command in Git Bash. It turns `/usage` into a file path.

If agy is on another computer, use a [reporter](reporters.md).

## How often readings are taken

While something is asking the server for readings, each provider is read about every three minutes. With no display, dashboard or monitor open, nothing is collected.

A provider that fails is tried again after 1 to 10 minutes, depending on the cause, then less and less often, up to every 30 minutes. If it asks for a longer wait, the server waits up to 6 hours. A changed key, switch or sign-in is tried at once. After ten minutes without a reading, the feed is marked **stale**.
