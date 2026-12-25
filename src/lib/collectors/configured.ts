import { agyAvailable } from "@/lib/collectors/antigravity";
import { PROVIDER_ACCESS } from "@/lib/collectors/health";
import { reportedSources } from "@/lib/reporters";
import { credential, readSecrets } from "@/lib/secrets";
import type { FeedSource } from "@/lib/types";

/** The Kimi Code plan key, whichever env/secret name it arrived under. */
export async function kimiCodeCandidate(resolve = credential): Promise<string | undefined> {
  return (
    (await resolve("MOONSHOT_API_KEY")) ||
    (await resolve("KIMI_API_KEY")) ||
    (await resolve("KIMI_CODING_API_KEY"))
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
export async function kimiPlatformKey(resolve = credential): Promise<string | undefined> {
  const dedicated = await resolve("MOONSHOT_PLATFORM_KEY");
  if (dedicated) return dedicated;
  const legacy = await kimiCodeCandidate(resolve);
  return legacy && !isKimiCodeKey(legacy) ? legacy : undefined;
}

/**
 * Sources whose credential is actually present (env or secrets.json). The
 * device roster and dashboard hide collector feeds outside this set, so a
 * fresh install shows only what can report real numbers. Server-only: this
 * reads the secret store.
 */
export async function configuredSources(): Promise<Set<FeedSource>> {
  const stored = await readSecrets();
  const resolve = (name: string) => credential(name, stored);
  const out = new Set<FeedSource>();
  // Key-based providers share the registry used for sign-in advice and backoff.
  // The two Moonshot products need to distinguish key prefixes below.
  for (const id of Object.keys(PROVIDER_ACCESS) as FeedSource[]) {
    const access = PROVIDER_ACCESS[id];
    if (!access || id === "kimi" || id === "kimi-api" || access.kind === "flag") continue;
    const values = await Promise.all(access.secrets.map(resolve));
    if (access.kind === "login" ? !values.includes("1") : !values.some(Boolean)) continue;
    if (id === "grok" && !(await resolve("XAI_TEAM_ID"))) continue;
    out.add(id);
  }
  const kimiKey = await kimiCodeCandidate(resolve);
  if (kimiKey && isKimiCodeKey(kimiKey)) out.add("kimi");
  if (await kimiPlatformKey(resolve)) out.add("kimi-api");
  // One agy run feeds both pools, so one flag turns on both. A host without
  // agy (the phone, usually) keeps them off the roster instead of showing two
  // permanently waiting rows.
  if ((await resolve("ANTIGRAVITY_USAGE")) === "1" && agyAvailable()) {
    out.add("antigravity");
    out.add("antigravity-3p");
  }
  // Another computer has sent readings for these, so nothing is needed here.
  for (const source of await reportedSources()) out.add(source);
  return out;
}
