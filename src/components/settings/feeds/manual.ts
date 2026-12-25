import type { WindowKey } from "@/lib/types";

export type Period = "hour" | "day" | "week" | "month";

/** Three significant digits, and never 0. */
const tidy = (n: number) => Math.max(Number(n.toPrecision(3)), 0.01);

/**
 * A feed counts by the hour, the day and the week, but people know one number.
 * Longer periods get that number times over. Shorter ones get all of it, so they
 * never fill up before the limit that matters. A month becomes its weekly share.
 */
export function limitsFor(amount: number, per: Period): Record<WindowKey, number> {
  switch (per) {
    case "hour":
      return { hour: amount, day: tidy(amount * 24), week: tidy(amount * 24 * 7) };
    case "day":
      return { hour: amount, day: amount, week: tidy(amount * 7) };
    case "week":
      return { hour: amount, day: amount, week: amount };
    case "month": {
      const week = tidy((amount * 7) / 30);
      return { hour: week, day: week, week };
    }
  }
}

export type FeedTemplate = {
  key: string;
  title: string;
  description: string;
  label: string;
  short: string;
  unit: string;
  group: "sub" | "api";
  amount: string;
  per: Period;
};

export const FEED_TEMPLATES: readonly FeedTemplate[] = [
  {
    key: "build-minutes",
    title: "Build minutes",
    description: "Your CI adds the minutes after each run.",
    label: "Build minutes",
    short: "BUILD MIN",
    unit: "min",
    group: "sub",
    amount: "2000",
    per: "month",
  },
  {
    key: "monthly-quota",
    title: "A monthly quota",
    description: "For any tool with a fixed amount each month.",
    label: "",
    short: "",
    unit: "uses",
    group: "sub",
    amount: "500",
    per: "month",
  },
  {
    key: "daily-requests",
    title: "Daily requests",
    description: "Your script adds one for each call it makes.",
    label: "Daily requests",
    short: "REQUESTS",
    unit: "calls",
    group: "sub",
    amount: "1000",
    per: "day",
  },
  {
    key: "blank",
    title: "Something else",
    description: "Start with an empty form.",
    label: "",
    short: "",
    unit: "units",
    group: "sub",
    amount: "",
    per: "week",
  },
];

export type SnippetLanguage = "curl" | "powershell" | "node";

/**
 * A command that adds 1 to a feed. The admin token is read from the environment,
 * so the command holds no secret. `origin` and `feedId` must already be safe
 * inside quotes: an origin from the URL parser, and an id the server made.
 */
export function ingestSnippet(language: SnippetLanguage, origin: string, feedId: string): string {
  const url = `${origin}/api/ingest`;
  if (language === "powershell") {
    return [
      `Invoke-RestMethod "${url}" -Method Post \``,
      `  -ContentType "application/json" \``,
      `  -Headers @{ "X-Quota-Token" = $env:QUOTA_TOKEN } \``,
      `  -Body '{"feedId":"${feedId}","amount":1}'`,
    ].join("\n");
  }
  if (language === "node") {
    return [
      `const res = await fetch("${url}", {`,
      `  method: "POST",`,
      `  headers: {`,
      `    "content-type": "application/json",`,
      `    "x-quota-token": process.env.QUOTA_TOKEN,`,
      `  },`,
      `  body: JSON.stringify({ feedId: "${feedId}", amount: 1 }),`,
      `});`,
      `if (!res.ok) throw new Error(await res.text());`,
    ].join("\n");
  }
  return [
    `curl -X POST "${url}" \\`,
    `  -H "Content-Type: application/json" \\`,
    `  -H "X-Quota-Token: $QUOTA_TOKEN" \\`,
    `  -d '{"feedId":"${feedId}","amount":1}'`,
  ].join("\n");
}
