import { credential } from "@/lib/secrets";
import type { FeedSource } from "@/lib/types";

/** The Kimi Code plan key, whichever env/secret name it arrived under. */
export async function kimiCodeCandidate(): Promise<string | undefined> {
  return (
    (await credential("MOONSHOT_API_KEY")) ||
    (await credential("KIMI_API_KEY")) ||
    (await credential("KIMI_CODING_API_KEY"))
  );
}

export function isKimiCodeKey(key: string) {
  return key.startsWith("sk-kimi-");
}

/**
 * The Moonshot Open Platform (balance) key. MOONSHOT_PLATFORM_KEY is the
 * dedicated home; a non-code key left in MOONSHOT_API_KEY keeps working the
 * way it did before the Kimi API feed split out (legacy migration path).
 */
export async function kimiPlatformKey(): Promise<string | undefined> {
  const dedicated = await credential("MOONSHOT_PLATFORM_KEY");
  if (dedicated) return dedicated;
  const legacy = await kimiCodeCandidate();
  return legacy && !isKimiCodeKey(legacy) ? legacy : undefined;
}

/**
 * Sources whose credential is actually present (env or secrets.json). The
 * device roster and dashboard hide collector feeds outside this set, so a
 * fresh install shows only what can report real numbers. Server-only: this
 * reads the secret store.
 */
export async function configuredSources(): Promise<Set<FeedSource>> {
  const out = new Set<FeedSource>();
  if (await credential("OPENAI_ADMIN_KEY")) out.add("openai");
  if (await credential("ANTHROPIC_ADMIN_KEY")) out.add("anthropic");
  // Opt-in flag, not a key: only the literal "1" counts, matching the
  // collector's own gate in collectors/claude.ts. The Fable feed reads the
  // same login and the same payload, so the same flag turns it on.
  if ((await credential("CLAUDE_USAGE")) === "1") {
    out.add("claude");
    out.add("claude-fable");
  }
  if ((await credential("CODEX_USAGE")) === "1") out.add("codex");
  if (await credential("OPENCODE_API_KEY")) out.add("opencode");
  const kimiKey = await kimiCodeCandidate();
  if (kimiKey && isKimiCodeKey(kimiKey)) out.add("kimi");
  if (await kimiPlatformKey()) out.add("kimi-api");
  // Same key resolution as collectZai — either name turns the feed on.
  if ((await credential("ZAI_API_KEY")) || (await credential("GLM_API_KEY"))) out.add("zai");
  if ((await credential("XAI_MANAGEMENT_KEY")) && (await credential("XAI_TEAM_ID"))) out.add("grok");
  if ((await credential("GROK_USAGE")) === "1") out.add("grok-sub");
  if (await credential("CURSOR_COOKIE")) out.add("cursor");
  return out;
}
