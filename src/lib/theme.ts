import type { AlertLevel } from "@/lib/types";

/** P3 amber CRT skin. Keep firmware COL_* macros in lockstep with these hex values. */
export const phosphor = {
  bg: "#140c04",
  well: "#080603",
  panel: "#2a1c0c",
  line: "#4a3214",
  dim: "#8a6840",
  text: "#ffe0b0",
  glow: "#ffc857",
  bloom: "rgba(255, 200, 87, 0.16)",
  sweep: "rgba(255, 210, 122, 0.22)",
  ok: "#ffc857",
  warn: "#ff8c42",
  crit: "#ff4d3a",
} as const;

export const bezel = {
  shell: "linear-gradient(180deg,#3a3024 0%,#221c16 55%,#14110e 100%)",
  border: "#4a4034",
  label: "#c4b49a",
  mute: "#8a7b68",
  grill: "#3a3228",
  buttonRim: "#5a4e40",
  buttonCore: "#2a241e",
  shadow: "#0c0a08",
} as const;

export const LEVEL_COLOR: Record<AlertLevel, string> = {
  ok: phosphor.ok,
  warn: phosphor.warn,
  crit: phosphor.crit,
};

export const FEED_COLORS = {
  openai: "#ffd27a",
  claude: "#ff8c42",
  kimi: "#ffb347",
  zai: "#e8c9a0",
  grok: "#ffd27a",
  xApi: "#ffb347",
  github: "#ff8c42",
  vercel: "#e8c9a0",
} as const;
