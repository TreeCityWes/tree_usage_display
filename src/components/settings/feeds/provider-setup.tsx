"use client";

import { useState } from "react";
import { FixSteps } from "@/components/health";
import { Button, Dialog, Icon, StatusIcon, Switch } from "@/components/ui";
import type { CollectorProviderStatus } from "@/lib/types";
import type { ProviderGuide } from "../providers";
import { CredentialInput, endsIn } from "../secret-field";
import { useConfig } from "../use-config";
import { CheckResult, TrustNotes } from "./connection";
import { useFeeds } from "./context";
import { checkCredential } from "./credential-check";

/** One provider, start to finish: what it shows, where to get the key or login, then a test. */
export function ProviderSetup({ guide, onClose }: { guide: ProviderGuide; onClose: () => void }) {
  const { config, drafts, error, feeds, missingSources, reload, restoreProvider, saveConfig, saveSecret, setDrafts } = useConfig();
  const { check, checking, checkError, refresh, reveal } = useFeeds();
  const [saving, setSaving] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const [result, setResult] = useState<CollectorProviderStatus | null>(null);
  const secrets = config?.secrets ?? {};
  const source = guide.sources[0];
  const mine = feeds.filter((feed) => (guide.sources as string[]).includes(feed.source));
  const flagStatus = guide.flag ? secrets[guide.flag] : undefined;
  const flagFromEnv = flagStatus?.source === "env";

  const checks = guide.fields.map((field) => ({ field, status: secrets[field.key], ...checkCredential(field.key, drafts[field.key] ?? "") }));
  const complete = checks.every(({ field, value, status }) => field.optional || value !== "" || status?.set);
  const doubtful = checks.some(({ verdict }) => verdict === "wrong");
  const testing = saving || checking === source;
  const works = result?.code === "ok";

  /** Feeds that were removed or switched off come back, then the provider is asked once. */
  const turnOnAndTest = async () => {
    for (const missing of guide.sources) if (missingSources.includes(missing)) await restoreProvider(missing);
    const off = mine.filter((feed) => !feed.enabled);
    if (off.length > 0 && !(await saveConfig({ feeds: off.map(({ id }) => ({ id, enabled: true })) }))) return false;
    setResult((await check(source)) ?? null);
    await Promise.all([reload(), refresh()]);
    return true;
  };
  const run = async (save: () => Promise<boolean>) => {
    if (testing) return;
    setSaving(true);
    setSaveFailed(false);
    setResult(null);
    setSaveFailed(!((await save()) && (await turnOnAndTest())));
    setSaving(false);
  };
  const saveAll = async () => {
    for (const { field, value } of checks) if (value && !(await saveSecret(field.key, value))) return false;
    return true;
  };

  const close = () => {
    // A key pasted and then abandoned should not stay in the page.
    setDrafts((prev) => ({ ...prev, ...Object.fromEntries(guide.fields.map((field) => [field.key, ""])) }));
    onClose();
  };
  const saved = guide.flag ? flagStatus?.set === true : checks.every(({ field, status }) => field.optional || status?.set);
  const typed = checks.some(({ value }) => value !== "");

  return (
    <Dialog
      open
      size="md"
      onClose={close}
      dismissible={!testing}
      title={works ? `${guide.name} is connected` : `Add ${guide.name}`}
      description={works ? undefined : guide.shows}
      footer={
        works ? (
          <>
            <Button onClick={close}>Add another</Button>
            <Button
              variant="primary"
              data-autofocus
              onClick={() => {
                close();
                if (mine[0]) reveal(mine[0].id);
              }}
            >
              Done
            </Button>
          </>
        ) : (
          <>
            <Button onClick={close} disabled={testing}>
              {saved ? "Close" : "Cancel"}
            </Button>
            {(!guide.flag || saved) && (
              <Button variant={doubtful ? "secondary" : "primary"} busy={testing} disabled={!complete} onClick={() => void run(saveAll)}>
                {testing ? "Testing" : !typed && saved ? "Test again" : doubtful ? "Save anyway and test" : "Save and test"}
              </Button>
            )}
          </>
        )
      }
    >
      {works && result ? (
        <div role="status" className="flex flex-col gap-4">
          <CheckResult health={result} />
          <p className="text-dim">
            {mine.length > 1 ? `${mine.map((feed) => feed.label).join(" and ")} are` : `${mine[0]?.label ?? guide.name} is`} on your dashboard and screens now.
            {mine.some((feed) => feed.unit === "usd") && " Next, set the budget its bar is measured against."}
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-5">
          <FixSteps steps={guide.steps} />

          {guide.flag ? (
            <div className="rounded-sm border border-line bg-well px-4 py-3">
              <Switch
                label={`Use the ${guide.name} login on this server`}
                hint={flagFromEnv ? `Set in the server's environment as ${guide.flag}. Change it there, then restart the server.` : "The login is only read. It is never changed or sent anywhere but to the vendor."}
                checked={flagStatus?.set === true}
                disabled={flagFromEnv || testing}
                onCheckedChange={(on) => void (on ? run(() => saveSecret(guide.flag!, "1")) : saveSecret(guide.flag!, "").then(() => setResult(null)))}
              />
            </div>
          ) : (
            <form
              className="flex flex-col gap-4"
              onSubmit={(event) => {
                event.preventDefault();
                if (complete) void run(saveAll);
              }}
            >
              {checks.map(({ field, status }) =>
                status?.source === "env" ? (
                  <p key={field.key} className="flex gap-2 text-text">
                    <Icon name="lock" className="text-dim" />
                    <span>
                      {field.label} is set in the server&apos;s environment as <code className="t-num break-all">{field.key}</code>
                      {endsIn(status)}. Change it there, then restart the server.
                    </span>
                  </p>
                ) : (
                  <div key={field.key} className="flex flex-col gap-1.5">
                    <CredentialInput field={field} disabled={testing} />
                    {status?.set && (
                      <p className="flex items-center gap-1.5 text-[0.8125rem] text-dim">
                        <StatusIcon state="ok" size={14} label="" />
                        Saved{endsIn(status)}. Paste another to replace it.
                      </p>
                    )}
                  </div>
                ),
              )}
              {/* Enter in a box submits; the visible button is in the footer. */}
              <button type="submit" hidden />
              <p className="flex gap-2 text-[0.8125rem] text-dim">
                <Icon name="lock" size={16} className="mt-0.5" />
                It is kept on this server, is never shown again, and is sent only to the vendor that issued it.
              </p>
            </form>
          )}

          <div role="status">
            {testing ? (
              <p className="flex items-center gap-2 text-text">
                <Icon name="refresh" size={18} className="ui-spin text-dim" />
                Asking {guide.name} for your usage…
              </p>
            ) : (
              result && <CheckResult health={result} />
            )}
          </div>
          {(checkError || (saveFailed && error)) && (
            <p role="alert" className="flex gap-2 text-crit">
              <Icon name="crit" size={18} className="mt-px" />
              {checkError ?? error}
            </p>
          )}

          <TrustNotes guide={guide} />
        </div>
      )}
    </Dialog>
  );
}
