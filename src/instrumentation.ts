/**
 * Runs once when the server starts. On a fresh install it prints the one-time
 * setup code to the terminal (or `docker compose logs`), so the person who
 * started the server can claim the admin password before anyone else on the
 * network can.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  // Read the three watcher credentials together. No access to its other account settings.
  if (process.env.MONITOR_TELEGRAM_CREDENTIALS === "1") {
    const { readFile } = await import("node:fs/promises");
    const directory = process.env.CREDENTIALS_DIRECTORY;
    if (!directory) throw new Error("Telegram credentials directory missing");
    const [token, chat, topic] = await Promise.all(["telegram-token", "telegram-chat", "telegram-topic"]
      .map(async (name) => (await readFile(directory + "/" + name, "utf8")).trim()));
    if (!token || !chat) throw new Error("Telegram credentials incomplete");
    process.env.TELEGRAM_BOT_TOKEN = token;
    process.env.TELEGRAM_CHAT_ID = chat;
    process.env.TELEGRAM_THREAD_ID = topic;
  }
  const { announceSetupCode } = await import("./lib/admin-auth");
  await announceSetupCode();
  if (process.env.MONITOR_ORIGIN) {
    const { startHeartbeat } = await import("./lib/heartbeat");
    startHeartbeat(process.env.MONITOR_ORIGIN);
  }
}
