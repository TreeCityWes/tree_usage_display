/**
 * Runs once when the server starts. On a fresh install it prints the one-time
 * setup code to the terminal (or `docker compose logs`), so the person who
 * started the server can claim the admin password before anyone else on the
 * network can.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { announceSetupCode } = await import("./lib/admin-auth");
  await announceSetupCode();
  if (process.env.MONITOR_ORIGIN) {
    const { startHeartbeat } = await import("./lib/heartbeat");
    startHeartbeat(process.env.MONITOR_ORIGIN);
  }
}
