import { SettingError } from "@/lib/setting-error";
import type { FeedConfig, FeedSource } from "@/lib/types";

const shared: Partial<Record<FeedSource, FeedSource>> = {
  "claude-fable": "claude",
  "antigravity-3p": "antigravity",
};

export function billingSource(source?: FeedSource) {
  return source && shared[source];
}

export function parseMonthlyCents(value: unknown, source?: FeedConfig["source"]) {
  if (billingSource(source)) throw new SettingError("Set the price on the parent subscription.");
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0 || value > 99_999_999) {
    throw new SettingError("Enter a monthly USD price between 0 and 999999.99 in whole cents.");
  }
  return value;
}

export const monthlyPrice = (cents: number) => `$${(cents / 100).toFixed(2)}`;
