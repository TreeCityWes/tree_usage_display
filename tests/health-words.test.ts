import { describe, expect, it } from "vitest";
import { groupProblems, sinceText } from "@/components/health/words";
import type { CollectorProviderStatus } from "@/lib/types";

const NOW = Date.UTC(2026, 11, 24, 12);
const DAY = 86_400_000;
const failing = (id: CollectorProviderStatus["id"], extra: Partial<CollectorProviderStatus> = {}): CollectorProviderStatus => ({
  id, label: id, state: "error", detail: "", code: "login-expired", title: id, fix: [], checkedAt: NOW, ...extra,
});

describe("health words", () => {
  it("shows feeds behind one login as one problem, in the order given", () => {
    const groups = groupProblems([failing("grok-sub"), failing("claude-fable"), failing("codex"), failing("claude")]);
    expect(groups.map(({ lead, others }) => [lead.id, ...others.map((p) => p.id)])).toEqual([["grok-sub"], ["claude-fable", "claude"], ["codex"]]);
  });

  it("says how long and how old, or that there was never a reading", () => {
    expect(sinceText(failing("codex", { since: NOW - 20 * DAY, lastOkAt: NOW - 20 * DAY }), NOW)).toMatch(/^Not working for 20 days\. The screens still show the reading from .+\.$/);
    expect(sinceText(failing("codex", { since: NOW }), NOW)).toBe("Started just now. There has been no reading yet.");
  });
});
