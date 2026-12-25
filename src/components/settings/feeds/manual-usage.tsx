"use client";

import { useState } from "react";
import { Button, CopyButton, Disclosure, Input, Segmented } from "@/components/ui";
import { reporterServer } from "@/lib/reporter-commands";
import type { ConfigFeed } from "../types";
import { useConfig } from "../use-config";
import { useFeeds } from "./context";
import { ingestSnippet, type SnippetLanguage } from "./manual";

const LANGUAGES = [
  { value: "curl", label: "curl" },
  { value: "powershell", label: "PowerShell" },
  { value: "node", label: "Node" },
] as const;

/** The command that adds 1 to a feed, in the reader's language. */
export function IngestSnippet({ feedId }: { feedId: string }) {
  const { origin } = useConfig();
  const [language, setLanguage] = useState<SnippetLanguage>("curl");
  const code = ingestSnippet(language, reporterServer(origin) ?? "http://localhost:43127", feedId);
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <Segmented label="Language" hideLabel options={LANGUAGES} value={language} onValueChange={setLanguage} />
        <CopyButton value={code} label="Copy" />
      </div>
      <pre tabIndex={0} role="region" aria-label="Command that adds 1" className="max-w-full overflow-x-auto rounded-sm border border-edge bg-well p-3 font-mono text-[0.8125rem] leading-relaxed text-text">
        {code}
      </pre>
      <p className="max-w-prose text-[0.8125rem] text-dim">
        Scripts sign in with a token. Choose a long random one, set it as <code className="t-num text-text">QUOTA_TOKEN</code> for this server and restart it, then set the same value where the script runs.
      </p>
    </div>
  );
}

/** Adding to a feed by hand, or from a script. */
export function ManualUsage({ feed }: { feed: ConfigFeed }) {
  const { busy, ingestDrafts, logUsage, setIngestDrafts } = useConfig();
  const { refresh } = useFeeds();
  const draft = ingestDrafts[feed.id] ?? "1";
  const valid = Number(draft) > 0;
  return (
    <section aria-label={`Log usage for ${feed.label}`} className="flex flex-col gap-4">
      <h4 className="font-heading text-base font-semibold text-text">Log usage</h4>
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (!busy && valid) void logUsage(feed).then(refresh);
        }}
      >
        <Input
          label="Amount to add"
          fieldClassName="w-44"
          mono
          inputMode="decimal"
          suffix={feed.unit}
          className="pr-20"
          value={draft}
          onValueChange={(value) => setIngestDrafts((prev) => ({ ...prev, [feed.id]: value }))}
        />
        <Button type="submit" icon="plus" busy={busy} disabled={!valid}>
          Add
        </Button>
      </form>
      <p className="max-w-prose text-[0.8125rem] text-dim">It counts towards the hour, the day and the week. Each starts again from zero when it ends.</p>
      <Disclosure title="Log it from a script">
        <IngestSnippet feedId={feed.id} />
      </Disclosure>
    </section>
  );
}
