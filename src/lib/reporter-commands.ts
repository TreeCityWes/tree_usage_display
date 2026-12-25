/** The commands the settings page offers for setting up scripts/reporter.mjs on another computer. */

export type ReporterOs = "windows" | "macos" | "linux";

/** The URL parser lets quotes, `$` and backticks into a host name; a shell command must not. */
const PLAIN_HOST = /^(\[[0-9a-f:.]+\]|[a-z0-9._-]+)$/;

/** The address another computer can use, as a bare origin that is safe inside a quoted command, or null. */
export function reporterServer(raw: string): string | null {
  try {
    const url = new URL(raw.trim());
    const web = url.protocol === "http:" || url.protocol === "https:";
    return web && !url.username && !url.password && PLAIN_HOST.test(url.hostname) ? url.origin : null;
  } catch {
    return null;
  }
}

/** True for an address that only means this server when typed on this server. */
export function isLoopback(origin: string): boolean {
  const host = new URL(origin).hostname;
  return host === "localhost" || host.endsWith(".localhost") || host.startsWith("127.") || host === "[::1]" || host === "0.0.0.0";
}

/**
 * `setup` downloads the script, saves the address and token, and sends the first
 * report. `schedule` prints the commands that keep it running, which depend on
 * where Node is on that computer.
 */
export function reporterCommands(os: ReporterOs, server: string, token: string): { setup: string; schedule: string } {
  if (os === "windows") {
    return {
      setup: [
        `$dir = "$env:LOCALAPPDATA\\usage-reporter"`,
        `New-Item -ItemType Directory -Force $dir | Out-Null`,
        `Invoke-WebRequest "${server}/reporter.mjs" -OutFile "$dir\\reporter.mjs" -UseBasicParsing`,
        `$env:USAGE_REPORTER_TOKEN = "${token}"`,
        `node "$dir\\reporter.mjs" --server "${server}" --save --once`,
        // Saved by now, so it need not stay in this window's environment.
        `Remove-Item Env:USAGE_REPORTER_TOKEN`,
      ].join("\n"),
      schedule: `node "$env:LOCALAPPDATA\\usage-reporter\\reporter.mjs" --install`,
    };
  }
  return {
    setup: [
      `mkdir -p ~/.local/share/usage-reporter`,
      `curl -fsS "${server}/reporter.mjs" -o ~/.local/share/usage-reporter/reporter.mjs`,
      `USAGE_REPORTER_TOKEN="${token}" \\`,
      `  node ~/.local/share/usage-reporter/reporter.mjs --server "${server}" --save --once`,
    ].join("\n"),
    schedule: `node ~/.local/share/usage-reporter/reporter.mjs --install`,
  };
}
