import { CollectorError, asRecord, cred, fetchJson, num } from "@/lib/collectors/http";
import type { AdapterResult, CollectorWindows } from "@/lib/collectors/types";

// Cursor has no public usage API; this uses the dashboard's own endpoints with
// the user's WorkosCursorSessionToken cookie (opt-in via CURSOR_COOKIE).
// Modern plans (Pro/Pro+/Ultra) expose the real plan meter at
// GET /api/usage-summary — individualUsage.plan.totalPercentUsed is the same
// "You've used N% of your included total usage" number the dashboard shows
// (it accounts for bonus credits and discounted auto-model pricing; raw
// aggregated API-price cents wildly overcount it). Legacy plans still expose
// a fast-request cap on /api/usage; kept as a fallback. The meter is one
// monthly cycle, carried in the week slot with code "M" and resetAt at the
// billing-cycle end.

const MONTH_MS_FALLBACK = 30 * 24 * 60 * 60 * 1000;

/** Cookie values are stored URL-encoded (`user_x%3A%3Ajwt`); accept either form. */
export function normalizeCursorCookie(raw: string) {
  const decoded = raw.includes("%") ? decodeURIComponent(raw) : raw;
  const userId = decoded.includes("::") ? decoded.slice(0, decoded.indexOf("::")) : null;
  return { value: encodeURIComponent(decoded), userId };
}

export type CursorSummary = { pct: number; cycleEnd: number; plan: string };

export function parseCursorSummary(json: unknown): CursorSummary | null {
  const root = asRecord(json);
  const plan = asRecord(asRecord(root?.individualUsage)?.plan);
  const pct = num(plan?.totalPercentUsed);
  if (pct === null || plan?.enabled === false) return null;
  const endRaw = typeof root?.billingCycleEnd === "string" ? Date.parse(root.billingCycleEnd) : NaN;
  return {
    pct,
    cycleEnd: Number.isFinite(endRaw) ? endRaw : Date.now() + MONTH_MS_FALLBACK,
    plan: typeof root?.membershipType === "string" ? root.membershipType.replace(/_/g, " ") : "plan",
  };
}

export function parseCursorUsage(json: unknown): CollectorWindows | null {
  const root = asRecord(json);
  const gpt4 = asRecord(root?.["gpt-4"]);
  const used = num(gpt4?.numRequests);
  const limit = num(gpt4?.maxRequestUsage);
  if (used === null || limit === null || limit <= 0) return null;

  const startRaw = typeof root?.startOfMonth === "string" ? Date.parse(root.startOfMonth) : NaN;
  let resetAt: number | undefined;
  if (Number.isFinite(startRaw)) {
    // One month after the cycle start, day clamped — setUTCMonth on a day-31
    // date overflows into the month after (Jan 31 + 1 month = Mar 3). A start
    // late in the month resets on the shorter month's last day instead.
    const start = new Date(startRaw);
    const y = start.getUTCFullYear();
    const m = start.getUTCMonth() + 1;
    const lastDay = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    resetAt = Date.UTC(
      y,
      m,
      Math.min(start.getUTCDate(), lastDay),
      start.getUTCHours(),
      start.getUTCMinutes(),
      start.getUTCSeconds(),
      start.getUTCMilliseconds(),
    );
  } else {
    resetAt = Date.now() + MONTH_MS_FALLBACK;
  }

  return { week: { used: (used / limit) * 100, resetAt, code: "M" } };
}

export async function collectCursor(): Promise<AdapterResult> {
  const cookie = await cred("CURSOR_COOKIE");
  if (!cookie) {
    return { status: { state: "skipped", code: "not-configured", detail: "Set CURSOR_COOKIE (WorkosCursorSessionToken)." } };
  }

  const { value, userId } = normalizeCursorCookie(cookie);
  const user = (await cred("CURSOR_USER_ID")) ?? userId;
  if (!user) {
    return {
      status: {
        state: "error",
        code: "key-rejected",
        title: "The Cursor cookie is incomplete",
        detail: "Cookie has no user id prefix; set CURSOR_USER_ID.",
      },
    };
  }

  const headers = { Cookie: `WorkosCursorSessionToken=${value}` };

  const summaryRes = await fetchJson("https://cursor.com/api/usage-summary", { headers }).catch(
    (err: unknown) => {
      // Older plans have no summary. A refused cookie, a rate limit or a dead
      // connection would only repeat on the second endpoint.
      if (err instanceof CollectorError && (err.code === "key-rejected" || err.code === "rate-limited" || err.code === "network")) throw err;
      return null;
    },
  );
  const summary = summaryRes ? parseCursorSummary(summaryRes.json) : null;
  if (summary) {
    return {
      feedId: "cursor",
      windows: { week: { used: summary.pct, resetAt: summary.cycleEnd, code: "M" } },
      status: {
        state: "ok",
        detail: `${summary.plan} month ${Math.round(summary.pct)}% of included usage`,
      },
    };
  }

  // Legacy plans: fast-request cap on the old usage endpoint.
  const { json } = await fetchJson(
    `https://cursor.com/api/usage?user=${encodeURIComponent(user)}`,
    { headers },
  );

  const windows = parseCursorUsage(json);
  if (!windows) {
    return {
      status: {
        state: "error",
        // A page instead of JSON is Cursor's sign-in screen.
        code: json === null ? "key-rejected" : "no-plan",
        detail: "No plan meter in usage-summary and no request cap in the legacy payload (expired cookie?).",
      },
    };
  }

  const root = asRecord(json);
  const gpt4 = asRecord(root?.["gpt-4"]);
  return {
    feedId: "cursor",
    windows,
    status: {
      state: "ok",
      detail: `month ${Math.round(windows.week!.used)}% (${num(gpt4?.numRequests)}/${num(gpt4?.maxRequestUsage)} fast requests)`,
    },
  };
}
