import { homedir } from "node:os";
import path from "node:path";
import type { FeedSource } from "@/lib/types";

/** The file a vendor's CLI keeps its login in. Read here, never written. */
export function cliLoginFile(cli: "claude" | "codex" | "grok"): string {
  if (cli === "claude") return path.join(homedir(), ".claude", ".credentials.json");
  const home = process.env[cli === "codex" ? "CODEX_HOME" : "GROK_HOME"]?.trim();
  // Literal directories keep the runtime lookup out of Turbopack’s project-wide file trace.
  if (home) return path.join(home, "auth.json");
  return cli === "codex" ? path.join(homedir(), ".codex", "auth.json") : path.join(homedir(), ".grok", "auth.json");
}

/** The sources that read such a file, so a new login is noticed as soon as it is written. */
export const CLI_LOGIN: Partial<Record<FeedSource, "claude" | "codex" | "grok">> = {
  claude: "claude",
  "claude-fable": "claude",
  codex: "codex",
  "grok-sub": "grok",
};
