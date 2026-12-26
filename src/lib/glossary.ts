/**
 * The words this app uses, each explained once in plain language. The guide
 * lists them all; anywhere else, use one in an InfoTip:
 *
 *   <InfoTip label={aboutTerm("stale")}>{GLOSSARY.stale.text}</InfoTip>
 *
 * Client-safe. Numbers here repeat constants of the code; tests/guide.test.ts
 * fails when they drift.
 */

export type GlossaryEntry = {
  term: string;
  /** One or two plain sentences. */
  text: string;
  /** Where the guide says more: an id on /guide. */
  section?: string;
};

export const GLOSSARY = {
  feed: { term: "Feed", text: "One plan or account whose usage is shown, such as Claude or Codex. One feed can have several limits.", section: "read" },
  limit: { term: "Limit", text: "How much a plan lets you use before you have to wait. It covers a fixed period, such as 5 hours or a week.", section: "limits" },
  reset: { term: "Reset", text: "The moment a limit starts over at zero. What you did not use is usually lost.", section: "limits" },
  used: { term: "Percent used", text: "How much of the limit is gone. This app always counts up, so 80% means 20% is left.", section: "read" },
  level: { term: "Level", text: "How full a limit is now: normal, high from its warning mark, or critical from its critical mark.", section: "read" },
  marks: { term: "Warning and critical marks", text: "The percentages at which a feed turns high and critical. They are 70% and 90% unless you change them for that feed.", section: "read" },
  dailyBudget: { term: "Daily usage budget", text: "The share of a limit you can use from now until local midnight at an even pace, or everything left if it resets sooner. A point means one percentage point of that limit.", section: "pace" },
  pace: { term: "Pace", text: "How fast you are using a limit, compared with how fast its time is passing. Half used at half time is an even pace.", section: "pace" },
  forecast: { term: "Forecast", text: "An estimate of where a limit ends up if you carry on at the same rate. It cannot know what you will do next.", section: "pace" },
  full: { term: "OUT ~3:40PM", text: "The time a limit runs out at your present pace, shown only when that is before the reset. It is the same forecast as on the dashboard. A later day is named, as in OUT ~TUE 5PM, and M OUT means the monthly limit.", section: "pace" },
  tight: { term: "Tight", text: "A limit that should last until its reset, but only just. A display counts them at its foot, as in 1 TIGHT.", section: "pace" },
  stale: { term: "Stale", text: "The provider has not given a reading for ten minutes, so the number shown is an old one. It is drawn dim and causes no usage alerts.", section: "words" },
  waiting: { term: "Waiting", text: "The feed is set up, but its first reading has not arrived yet.", section: "words" },
  idle: { term: "Idle", text: "The limit exists, but its clock is not running. It starts with your next use.", section: "words" },
  ghost: { term: "Dimmed feed", text: "A feed you chose to keep in view without it counting. It is drawn dim, sits last, and never raises an alert. A small display marks it TRACKED.", section: "words" },
  balance: { term: "Balance", text: "Money you paid in advance. It only goes down as you use it, and it never resets.", section: "words" },
  budget: { term: "Budget", text: "The dollar amount you set as 100% for a feed that is measured in money. It changes the bar, not what you may spend.", section: "words" },
  subscription: { term: "Subscription feed", text: "A plan with a fixed price and usage limits." },
  api: { term: "API feed", text: "Usage you pay for as you go, shown in dollars. It is a separate account from a chat or coding plan, even at the same company." },
  published: { term: "Published API", text: "An address the provider documents for reading your usage, so it should keep working.", section: "sources" },
  unofficial: { term: "Unofficial source", text: "The provider does not document this way of reading your usage. The numbers are its own, but it can change or stop without notice.", section: "sources" },
  reporter: { term: "Reporter", text: "A small program on another computer that reads a limit there and sends it to this server.", section: "antigravity" },
  face: { term: "Face", text: "The way a display draws your feeds, such as dials, rings or a station board. It changes the look, never the numbers." },
  palette: { term: "Palette", text: "The set of nine colours a face is drawn in." },
  quiet: { term: "Quiet hours", text: "The hours in which the displays go dark. They follow the server’s clock. Alerts can wait until they end." },
  demo: { term: "Demo mode", text: "The displays show made-up numbers for a recording. Collecting and alerts pause until you switch it off." },
  cyd: { term: "CYD", text: "Short for Cheap Yellow Display: a small touch screen with Wi-Fi that shows your feeds on your desk.", section: "cyd" },
  deviceToken: { term: "Device token", text: "An optional password for displays, set on the server as DEVICE_TOKEN. It can read the numbers and change nothing." },
} as const satisfies Record<string, GlossaryEntry>;

export type GlossaryKey = keyof typeof GLOSSARY;

/** The accessible name of an info button: "About stale". */
export function aboutTerm(key: GlossaryKey): string {
  const { term } = GLOSSARY[key];
  return `About ${/^[A-Z][a-z]/.test(term) ? term.charAt(0).toLowerCase() + term.slice(1) : term}`;
}
