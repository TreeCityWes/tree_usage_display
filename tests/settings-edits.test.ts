import { describe, expect, it } from "vitest";
import { editsFor, editsPatch, mergeEdits, NO_EDITS, withEdits } from "@/components/settings/edits";
import type { ConfigFeed } from "@/components/settings/types";

const feed = (id: string, label: string): ConfigFeed => ({
  id, label, short: id.toUpperCase(), unit: "%", color: "#ffffff", limits: { hour: 100, day: 100, week: 100 }, ghost: false, group: "sub", enabled: true, source: "manual", warnAt: 70, critAt: 90,
});
const server = { title: "DESK", feeds: [feed("a", "Alpha"), feed("b", "Beta")] };

describe("unsaved settings edits", () => {
  it("sends only what was changed, so another tab's change to the rest survives", () => {
    const edits = mergeEdits(mergeEdits({ feeds: { a: { label: "Al" } } }, { feeds: { a: { ghost: true } } }), { feeds: { a: { label: "Alph" } } });
    expect(editsPatch(edits)).toEqual({ feeds: [{ id: "a", label: "Alph", ghost: true }] });
    expect(editsPatch({ title: "X", feeds: {} })).toEqual({ title: "X" });
    expect(editsPatch(NO_EDITS)).toBeNull();
    expect(editsPatch(edits, "a")).toBeNull();
  });
  it("keeps letters typed while an earlier save was on its way", () => {
    // The answer knows "Al"; "Alpine" was typed since.
    const answer = { title: "DE", feeds: [feed("a", "Al"), feed("b", "Changed elsewhere")] };
    const shown = withEdits(answer, { title: "DESKTOP", feeds: { a: { label: "Alpine" } } });
    expect(shown.title).toBe("DESKTOP");
    expect(shown.feeds.map((f) => f.label)).toEqual(["Alpine", "Changed elsewhere"]);
    expect(withEdits(server, NO_EDITS)).toEqual({ title: "DESK", feeds: server.feeds });
  });
  it("forgets edits of a feed that is gone, and nothing else", () => {
    const edits = { title: "T", feeds: { a: { label: "x" }, gone: { label: "y" } } };
    expect(editsFor(server.feeds, edits)).toEqual({ title: "T", feeds: { a: { label: "x" } } });
    expect(editsFor(server.feeds, NO_EDITS)).toBe(NO_EDITS);
  });
});
