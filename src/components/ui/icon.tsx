import type { SVGProps } from "react";
import type { FeedSource } from "@/lib/types";

/** 20-unit grid, 1.5 stroke, round caps. A zero-length `h.01` draws a dot. */
const RING = "M17.5 10a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0z";
const PATHS = {
  // Places
  gauge: "M3.2 14.5a7.5 7.5 0 1 1 13.6 0M10 12l3.2-4.2M10 12h.01",
  chart: "M3 3v14h14M6 13l3.5-4 3 2.5L17 6",
  sliders: "M3 6h7.8M13.8 6H17M12.3 4v4M3 14h3.2M9.2 14H17M7.7 12v4",
  book: "M10 5.5C8.5 4.3 6 4 3 4v11.5c3 0 5.5.3 7 1.5 1.5-1.2 4-1.5 7-1.5V4c-3 0-5.5.3-7 1.5zM10 5.5V17",
  screen: "M3 4h14v9.5H3zM7 17h6M10 13.5V17",
  phone: "M6 2.5h8v15H6zM9.3 15h1.4",
  chip: "M5 5h10v10H5zM8 2.5V5M12 2.5V5M8 15v2.5M12 15v2.5M2.5 8H5M2.5 12H5M15 8h2.5M15 12h2.5",
  // Levels and states
  ok: `${RING}M6.8 10.3l2.3 2.3 4.2-4.8`,
  warn: "M10 3l7.7 13.5H2.3zM10 8v4M10 14.2h.01",
  crit: "M7 2.5h6l4.5 4.5v6L13 17.5H7L2.5 13V7zM10 6.3v4.5M10 13.5h.01",
  stale: `${RING}M10 5.8V10l2.8 1.8`,
  off: `${RING}M6.8 10h6.4`,
  info: `${RING}M10 9.2v4.3M10 6.5h.01`,
  help: `${RING}M7.9 8a2.1 2.1 0 1 1 3.2 1.8c-.7.5-1.1.9-1.1 1.6M10 13.8h.01`,
  link: "M2.5 8a11 11 0 0 1 15 0M5.3 11a7 7 0 0 1 9.4 0M8 14a3 3 0 0 1 4 0M10 16.8h.01",
  unlink: "M2.5 8a11 11 0 0 1 3.7-2.3M9.5 5a11 11 0 0 1 8 3M5.3 11a7 7 0 0 1 3.4-1.9M8 14a3 3 0 0 1 4 0M10 16.8h.01M3.5 3l13 14",
  // Actions
  check: "M4 10.5l4 4 8-9",
  close: "M5 5l10 10M15 5L5 15",
  plus: "M10 4v12M4 10h12",
  minus: "M4 10h12",
  copy: "M7 7h9.5v9.5H7zM13 7V3.5H3.5V13H7",
  eye: "M2 10s3-5.5 8-5.5 8 5.5 8 5.5-3 5.5-8 5.5S2 10 2 10zM12.3 10a2.3 2.3 0 1 1-4.6 0 2.3 2.3 0 0 1 4.6 0z",
  "eye-off": "M8 4.7c.6-.1 1.3-.2 2-.2 5 0 8 5.5 8 5.5s-.8 1.5-2.3 2.9M13 14.8c-.9.4-1.9.7-3 .7-5 0-8-5.5-8-5.5s1.1-2 3-3.6M3 3l14 14",
  external: "M8 4H4v12h12v-4M11.5 3.5h5v5M16.5 3.5l-7 7",
  logout: "M8 3.5H3.5v13H8M8 10h9M13.5 6.5L17 10l-3.5 3.5",
  refresh: "M16.5 10a6.5 6.5 0 1 1-2-4.7L16.5 7M16.5 3v4h-4",
  trash: "M3.5 5.5h13M8 5.5V3h4v2.5M5.5 5.5l.7 11.5h7.6l.7-11.5M8.5 9v5M11.5 9v5",
  edit: "M4 16l.8-3.6 8.7-8.7 2.8 2.8-8.7 8.7zM11.5 5.7l2.8 2.8",
  search: "M14 8.5a5.5 5.5 0 1 1-11 0 5.5 5.5 0 0 1 11 0zM12.5 12.5L17 17",
  upload: "M10 13V3.5M6 7.5l4-4 4 4M3.5 13v3.5h13V13",
  download: "M10 3.5V13M6 9l4 4 4-4M3.5 13v3.5h13V13",
  play: "M6 4l10 6-10 6z",
  expand: "M3.5 7.5v-4h4M12.5 3.5h4v4M16.5 12.5v4h-4M7.5 16.5h-4v-4",
  shrink: "M7.5 3.5v4h-4M16.5 7.5h-4v-4M12.5 16.5v-4h4M3.5 12.5h4v4",
  pause: "M7 4v12M13 4v12",
  drag: "M4 7.5h12M4 12.5h12",
  more: "M5 10h.01M10 10h.01M15 10h.01",
  "chevron-up": "M5 12.5l5-5 5 5",
  "chevron-down": "M5 7.5l5 5 5-5",
  "chevron-left": "M12.5 5l-5 5 5 5",
  "chevron-right": "M7.5 5l5 5-5 5",
  // Things
  lock: "M4.5 9h11v8h-11zM7 9V6.5a3 3 0 0 1 6 0V9",
  key: "M10 10a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0zM10 10h7.5v3M14 10v2.5",
  bell: "M5 14V9a5 5 0 0 1 10 0v5l1.5 1.5h-13zM8.5 17.8h3",
  moon: "M16.5 11.8A7 7 0 1 1 8.2 3.5a5.6 5.6 0 0 0 8.3 8.3z",
  sun: "M13 10a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM10 2.5v1.8M10 15.7v1.8M2.5 10h1.8M15.7 10h1.8M4.7 4.7L6 6M14 14l1.3 1.3M4.7 15.3L6 14M14 6l1.3-1.3",
  swatch: "M3 3h6v6H3zM11 3h6v6h-6zM3 11h6v6H3zM11 14h6M14 11v6",
  // Provider kinds: plain shapes, not anyone's logo
  arch: "M3 15.5V11a7 7 0 0 1 14 0v4.5M7 15.5V11a3 3 0 0 1 6 0v4.5M2 15.5h16",
  page: "M5 2.5h7l3.5 3.5v11.5H5zM8 9h4.5M8 12h4.5M8 15h2.5",
  receipt: "M4.5 2.5h11v15l-2.2-1.5-1.8 1.5-1.5-1.5-1.5 1.5L6.7 16l-2.2 1.5zM7.5 7h5M7.5 10.5h5",
  nodes: "M8.9 6.6l-3 6M11.1 6.6l3 6M7 14.5h6M12 4.7a2 2 0 1 1-4 0 2 2 0 0 1 4 0zM7 14.5a2 2 0 1 1-4 0 2 2 0 0 1 4 0zM17 14.5a2 2 0 1 1-4 0 2 2 0 0 1 4 0z",
  prompt: "M2.5 4h15v12h-15zM5.5 7.5L8 10l-2.5 2.5M10 12.5h4",
  brackets: "M7 5l-4.5 5L7 15M13 5l4.5 5-4.5 5M11.2 4L8.8 16",
  layers: "M10 2.5L17.5 6.5 10 10.5 2.5 6.5zM2.5 10L10 14l7.5-4M2.5 13.5l7.5 4 7.5-4",
  bolt: "M11 2.5L4.5 11.5H10l-1 6 6.5-9H10z",
  caret: "M7 3.5c1.5 0 3 .5 3 2v9c0 1.5-1.5 2-3 2M13 3.5c-1.5 0-3 .5-3 2M10 14.5c0 1.5 1.5 2 3 2M8 10h4",
  lift: "M10 12.5V3M6 7l4-4 4 4M3 16.5h14",
  "lift-split": "M10 12.5V3M6 7l4-4 4 4M3 16.5h2.5M8.8 16.5h2.4M14.5 16.5H17",
  cloud: "M6 15.5a3.5 3.5 0 0 1-.4-7 4.6 4.6 0 0 1 8.9-.6 3.8 3.8 0 0 1-.5 7.6z",
  wave: "M3 8.5v3M6.5 5.5v9M10 3v14M13.5 6.5v7M17 8.5v3",
  visor: "M3 11V8.5a4 4 0 0 1 4-4h6a4 4 0 0 1 4 4V11M2.5 11h15v3c-2 1.7-4.6 2.5-7.5 2.5S4.5 15.7 2.5 14zM8 12.5v1.5M12 12.5v1.5",
  fork: "M2.5 10h5c3 0 3-5 6-5h3.5M7.5 10c3 0 3 5 6 5h3.5M14.5 2.5L17 5l-2.5 2.5M14.5 12.5L17 15l-2.5 2.5",
  depth: "M2.5 6c1.9 0 1.9 1.5 3.75 1.5S8.1 6 10 6s1.9 1.5 3.75 1.5S15.6 6 17.5 6M4.5 11c1.4 0 1.4 1.3 2.75 1.3S8.6 11 10 11s1.4 1.3 2.75 1.3S14.1 11 15.5 11M8 15.5h4",
  tally: "M4.5 4v12M8.2 4v12M11.8 4v12M15.5 4v12M2.5 13.5l15-7",
} as const;

export type IconName = keyof typeof PATHS;
export const ICON_NAMES = Object.keys(PATHS) as IconName[];

export type IconProps = Omit<SVGProps<SVGSVGElement>, "name"> & {
  name: IconName;
  /** Pixels; 20 by default. */
  size?: number;
  /** Only when the icon stands alone and means something. Without it the icon is hidden from screen readers. */
  title?: string;
};

export function Icon({ name, size = 20, title, className, ...rest }: IconProps) {
  return (
    <svg
      viewBox="0 0 20 20"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className ? `shrink-0 ${className}` : "shrink-0"}
      {...(title ? { role: "img", "aria-label": title } : { "aria-hidden": true })}
      {...rest}
    >
      <path d={PATHS[name]} />
    </svg>
  );
}

const PROVIDER_ICON: Record<FeedSource, IconName> = {
  manual: "tally",
  openai: "nodes",
  anthropic: "receipt",
  claude: "arch",
  "claude-fable": "page",
  codex: "prompt",
  opencode: "brackets",
  kimi: "moon",
  "kimi-api": "moon",
  zai: "layers",
  grok: "bolt",
  "grok-sub": "bolt",
  cursor: "caret",
  antigravity: "lift",
  "antigravity-3p": "lift-split",
  ollama: "cloud",
  elevenlabs: "wave",
  copilot: "visor",
  openrouter: "fork",
  deepseek: "depth",
};

/** The neutral glyph for a feed's source. Unknown or missing sources get the manual tally. */
export function providerIcon(source: string | undefined): IconName {
  return PROVIDER_ICON[source as FeedSource] ?? "tally";
}
