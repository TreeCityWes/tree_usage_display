"use client";

import { useState, type FormEvent } from "react";
import { useConfig } from "@/components/settings/use-config";
import { Badge, Button, Card, CardHeader, Dialog, Disclosure, Icon, IconButton, Input, PasswordInput, Segmented, Skeleton, StatusIcon } from "@/components/ui";
import { parseTarget, SERVICE_NAMES, type AlertDeliveryResult, type AlertDestinationInfo } from "@/lib/alert-message";
import type { AlertsApi } from "./use-alerts";

const WEBHOOK_KEYS = ["WEBHOOK_URL", "WEBHOOK_URL_2", "WEBHOOK_URL_3"];
type Outcome = Pick<AlertDeliveryResult, "ok" | "detail"> & { label?: string };

const message = (err: unknown) => (err instanceof TypeError ? "The server did not answer. Check that it is running." : (err as Error).message);

/** Where alerts go: each destination with a real test, and a form to add one. */
export function DestinationsCard({ api }: { api: AlertsApi }) {
  const { config } = useConfig();
  const { data, error, saveSecrets, test } = api;
  const [outcomes, setOutcomes] = useState<Record<string, Outcome>>({});
  const [testing, setTesting] = useState<string | null>(null);
  const [removing, setRemoving] = useState<AlertDestinationInfo | null>(null);
  const [adding, setAdding] = useState(false);

  const destinations = data?.destinations ?? [];
  const used = (key: string) => destinations.some((d) => d.key === key);
  const freeKey = WEBHOOK_KEYS.find((key) => !used(key));
  const full = !freeKey && used("TELEGRAM");
  const formOpen = data !== null && !full && (adding || destinations.length === 0);

  const runTest = async (key: string) => {
    setTesting(key);
    try {
      const results = await test(key);
      setOutcomes((prev) => ({ ...prev, ...Object.fromEntries(results.map((r) => [r.key, r])) }));
    } catch (err) {
      setOutcomes((prev) => ({ ...prev, [key]: { ok: false, detail: message(err) } }));
    } finally {
      setTesting(null);
    }
  };

  const remove = async (target: AlertDestinationInfo) => {
    setRemoving(null);
    try {
      await saveSecrets(target.key === "TELEGRAM" ? { TELEGRAM_BOT_TOKEN: "", TELEGRAM_CHAT_ID: "" } : { [target.key]: "" });
      setOutcomes((prev) => Object.fromEntries(Object.entries(prev).filter(([key]) => key !== target.key)));
    } catch (err) {
      setOutcomes((prev) => ({ ...prev, [target.key]: { ok: false, detail: message(err) } }));
    }
  };

  return (
    <Card aria-labelledby="alerts-where">
      <CardHeader
        id="alerts-where"
        title="Where alerts go"
        icon="bell"
        description={
          destinations.length
            ? "Every alert goes to each of these."
            : "Get a message on your phone or in a chat when a limit is nearly used up. Nothing is sent until you add a place for it."
        }
        actions={
          destinations.length > 0 && !full && !adding ? (
            <Button size="sm" icon="plus" onClick={() => setAdding(true)}>
              Add another
            </Button>
          ) : undefined
        }
      />

      {error && (
        <p role="alert" className="mb-3 flex gap-2 text-sm text-crit">
          <Icon name="crit" size={18} className="mt-px" />
          {error}
        </p>
      )}
      {!data && !error && (
        <div aria-busy="true" className="flex flex-col gap-2">
          <Skeleton className="h-12" />
        </div>
      )}

      {destinations.length > 0 && (
        <ul className="divide-y divide-line rounded-sm border border-line">
          {destinations.map((d) => {
            const hint = d.key === "TELEGRAM" ? "" : (config?.secrets[d.key]?.hint ?? "");
            const outcome: Outcome | undefined = d.problem ? { ok: false, detail: d.problem, label: "Cannot be used yet" } : outcomes[d.key];
            const name = SERVICE_NAMES[d.service];
            return (
              <li key={d.key} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2.5 sm:px-4">
                <div className="min-w-0 flex-1 basis-40">
                  <p className="flex flex-wrap items-center gap-2 text-sm font-semibold text-text">
                    {name}
                    {d.env && <Badge icon="lock">Set on the server</Badge>}
                  </p>
                  <p className="truncate text-[0.8125rem] text-dim">
                    {d.host || "Address"}
                    {hint && <span className="t-num"> {hint}</span>}
                  </p>
                </div>
                <div className="flex items-center gap-1">
                  <Button size="sm" busy={testing === d.key} disabled={Boolean(d.problem) || (testing !== null && testing !== d.key)} onClick={() => void runTest(d.key)}>
                    {testing === d.key ? "Sending" : "Send test"}
                  </Button>
                  {!d.env && <IconButton icon="trash" label={`Remove ${name} ${d.host}`} onClick={() => setRemoving(d)} />}
                </div>
                <div role="status" className="basis-full empty:hidden">
                  {outcome && testing !== d.key && <OutcomeLine ok={outcome.ok} detail={outcome.detail} label={outcome.label} />}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {formOpen && (
        <AddDestination
          webhookKey={freeKey}
          telegram={!used("TELEGRAM")}
          first={destinations.length === 0}
          onCancel={() => setAdding(false)}
          onSave={async (patch, key) => {
            await saveSecrets(patch);
            setAdding(false);
            await runTest(key);
          }}
        />
      )}

      <Disclosure title="How to get an address" className="mt-4 bg-well">
        <dl className="flex flex-col gap-3 text-sm [&_dd]:text-dim [&_dt]:font-semibold [&_dt]:text-text">
          <div>
            <dt>ntfy (the quickest way to your phone)</dt>
            <dd>
              Install the ntfy app and subscribe to a topic name nobody would guess. The address is https://ntfy.sh/ followed by that name. For your own ntfy
              server write ntfy://192.168.1.20:2586/topic, or ntfys:// if it uses https.
            </dd>
          </div>
          <div>
            <dt>Discord</dt>
            <dd>Open the channel settings, then Integrations, Webhooks, New webhook, Copy webhook URL.</dd>
          </div>
          <div>
            <dt>Slack</dt>
            <dd>Create an app at api.slack.com/apps, turn on Incoming webhooks, and add one to a channel.</dd>
          </div>
          <div>
            <dt>Telegram</dt>
            <dd>Ask @BotFather for a new bot to get its token, then send your bot any message. @userinfobot tells you your chat ID.</dd>
          </div>
          <div>
            <dt>Anything else</dt>
            <dd>Any address that accepts a JSON POST works. The message is in the field called text. Devices on your own network are fine.</dd>
          </div>
        </dl>
      </Disclosure>

      <Dialog
        open={removing !== null}
        onClose={() => setRemoving(null)}
        size="sm"
        title={`Remove ${removing ? SERVICE_NAMES[removing.service] : ""}?`}
        description="Alerts stop going there, and the saved address is deleted. You need the address again to add it back."
        footer={
          <>
            <Button onClick={() => setRemoving(null)}>Keep it</Button>
            <Button variant="danger" onClick={() => removing && void remove(removing)}>
              Remove
            </Button>
          </>
        }
      />
    </Card>
  );
}

function OutcomeLine({ ok, detail, label = ok ? "Delivered" : "Not delivered" }: Outcome) {
  return (
    <p className="flex gap-2 text-[0.8125rem] leading-snug text-text">
      <StatusIcon state={ok ? "ok" : "crit"} label={ok ? "OK" : "Problem"} className="mt-px" />
      <span>
        <span className="font-semibold">{label}.</span> {detail}
      </span>
    </p>
  );
}

function AddDestination({
  webhookKey,
  telegram,
  first,
  onCancel,
  onSave,
}: {
  /** The next unused webhook setting; undefined when all are taken. */
  webhookKey: string | undefined;
  telegram: boolean;
  first: boolean;
  onCancel: () => void;
  onSave: (patch: Record<string, string>, key: string) => Promise<void>;
}) {
  const [picked, setPicked] = useState<"webhook" | "telegram">("webhook");
  const kind = !webhookKey ? "telegram" : !telegram ? "webhook" : picked;
  const [url, setUrl] = useState("");
  const [token, setToken] = useState("");
  const [chat, setChat] = useState("");
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  /** Problems show once someone tries to save, not while they are still pasting. */
  const [tried, setTried] = useState(false);

  const target = url.trim() ? parseTarget(url) : null;
  const problem = target === null ? "Paste an address first." : "problem" in target ? target.problem : undefined;
  const incomplete = kind === "webhook" ? Boolean(problem) : !token.trim() || !chat.trim();

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setTried(true);
    if (incomplete || saving) return;
    setSaving(true);
    setFailure(null);
    try {
      if (kind === "webhook" && webhookKey) await onSave({ [webhookKey]: url.trim() }, webhookKey);
      else await onSave({ TELEGRAM_BOT_TOKEN: token.trim(), TELEGRAM_CHAT_ID: chat.trim() }, "TELEGRAM");
      setUrl("");
      setToken("");
      setChat("");
      setTried(false);
    } catch (err) {
      setFailure(message(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={(event) => void submit(event)} noValidate className={first ? "flex flex-col gap-4" : "mt-4 flex flex-col gap-4 rounded-sm border border-line p-3 sm:p-4"}>
      {webhookKey && telegram && (
        <Segmented
          label="Send to"
          options={[
            { value: "webhook", label: "A web address" },
            { value: "telegram", label: "Telegram" },
          ]}
          value={kind}
          onValueChange={setPicked}
        />
      )}
      {kind === "webhook" ? (
        <PasswordInput
          label="Address"
          autoComplete="off"
          placeholder="https://"
          value={url}
          onValueChange={setUrl}
          error={tried ? problem : undefined}
          hint={
            target && !("problem" in target) ? (
              <span className="text-text">
                {target.service === "json" ? "Not a service we know, so it gets a plain JSON message." : `This is ${SERVICE_NAMES[target.service]}. Messages are laid out for it.`}
              </span>
            ) : (
              "From Discord, Slack, ntfy or anything that accepts a webhook. It is stored on your server and never shown again."
            )
          }
        />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          <PasswordInput
            label="Bot token"
            autoComplete="off"
            value={token}
            onValueChange={setToken}
            hint="From @BotFather."
            error={tried && !token.trim() ? "Paste the bot token." : undefined}
          />
          <Input
            label="Chat ID"
            mono
            autoComplete="off"
            value={chat}
            onValueChange={setChat}
            hint="A number, or @name for a channel."
            error={tried && !chat.trim() ? "Add the chat ID." : undefined}
          />
        </div>
      )}
      {failure && (
        <p role="alert" className="flex gap-2 text-sm text-crit">
          <Icon name="crit" size={18} className="mt-px" />
          {failure}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="primary" busy={saving}>
          {saving ? "Saving" : "Save and send a test"}
        </Button>
        {!first && (
          <Button variant="quiet" onClick={onCancel}>
            Cancel
          </Button>
        )}
      </div>
    </form>
  );
}
