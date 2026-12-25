import { describe, expect, it } from "vitest";
import { feedSettingsHref, linkedFeed } from "@/lib/feed-link";

const feeds = [{ id: "claude", source: "claude-sub" }, { id: "my feed&x", source: "manual" }, { id: "manual", source: "other" }];
const follow = (name: string) => linkedFeed(feeds, new URL(feedSettingsHref(name), "http://x").search);

describe("links to one feed's settings", () => {
  it("finds the feed by its id, or by its provider", () => {
    expect(follow("my feed&x")).toBe("my feed&x");
    expect(follow("claude-sub")).toBe("claude");
    expect(follow("manual")).toBe("manual");
  });

  it("opens nothing for a feed that is gone, or without a link", () => {
    expect(follow("removed")).toBeNull();
    expect(linkedFeed(feeds, "")).toBeNull();
    expect(new URL(feedSettingsHref("claude"), "http://x").hash).toBe("#feeds");
  });
});
