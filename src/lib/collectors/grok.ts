import { CollectorError, cred, fetchJson, asRecord, num } from "@/lib/collectors/http";
import type { AdapterResult } from "@/lib/collectors/types";

function remainingFromLedger(json: unknown) {
  const total = asRecord(asRecord(json)?.total);
  const cents = num(total?.val);
  if (cents === null) return null;
  // xAI uses an inverted ledger: credit purchases are negative entries and
  // spend is positive, so a negative total is prepaid credit still available.
  return -cents / 100;
}

/**
 * API billing is prepaid, so the one honest number is the balance itself —
 * hour/day/week spend windows against arbitrary budgets read as fake percents.
 */
export async function collectGrok(): Promise<AdapterResult> {
  const key = await cred("XAI_MANAGEMENT_KEY");
  const teamId = await cred("XAI_TEAM_ID");
  if (!key || !teamId) {
    return { status: { state: "skipped", code: "not-configured", detail: "Set XAI_MANAGEMENT_KEY and XAI_TEAM_ID." } };
  }

  const balanceJson = await fetchJson(`https://management-api.x.ai/v1/billing/teams/${teamId}/prepaid/balance`, {
    headers: { Authorization: `Bearer ${key}` },
  }).catch((err: unknown) => {
    if (err instanceof CollectorError && err.status === 404) {
      throw new CollectorError(err.message, 404, { code: "no-permission", title: "xAI does not know this team ID", fix: [
        { text: "Copy the team ID from the address bar at console.x.ai, for the team the management key belongs to.", href: "https://console.x.ai", linkLabel: "Open console.x.ai" },
        { text: "Paste it into Settings, under Grok.", href: "/config#feeds", linkLabel: "Open feed settings" },
      ] });
    }
    throw err;
  });
  const remaining = remainingFromLedger(balanceJson.json);
  if (remaining === null) {
    return { status: { state: "error", code: "format-changed", detail: "xAI prepaid balance unavailable." } };
  }

  const { readStore } = await import("@/lib/store");
  const store = await readStore();
  // The week "limit" doubles as the balance reference: bar fill = how far below it you've drained.
  // Match on source, not id — a restored provider feed may carry a different id.
  const cap = store.feeds.find((feed) => feed.source === "grok")?.limits.week ?? 80;
  return {
    feedId: "grok",
    windows: {
      // Overdraft pushes used past the cap (crit); a balance above the cap goes
      // negative and the snapshot layer shows the true remaining dollars.
      week: { used: cap - remaining, balance: remaining, code: "BAL" },
    },
    status: {
      state: "ok",
      detail:
        remaining < 0
          ? `-$${Math.abs(remaining).toFixed(2)} prepaid — overdrawn`
          : `$${remaining.toFixed(2)} prepaid left`,
    },
  };
}
