"use client";

import { useState } from "react";
import { Button, Icon, Input, PasswordInput } from "@/components/ui";
import { checkCredential } from "./feeds/credential-check";
import type { ProviderField } from "./providers";
import type { SecretStatus } from "./types";
import { useConfig } from "./use-config";

/** "ends in a1b2". The server only ever sends the last four characters. */
export function endsIn(status: SecretStatus | undefined): string {
  const tail = status?.hint.replace(/^·+/, "");
  return tail ? `, ends in ${tail}` : "";
}

/** The paste box for one credential, saying at once when something else was pasted. */
export function CredentialInput({ field, autoFocus, disabled }: { field: ProviderField; autoFocus?: boolean; disabled?: boolean }) {
  const { drafts, setDrafts } = useConfig();
  const draft = drafts[field.key] ?? "";
  const { verdict, message, cleaned } = checkCredential(field.key, draft);
  const props = {
    label: field.optional ? `${field.label} (optional)` : field.label,
    value: draft,
    onValueChange: (value: string) => setDrafts((prev) => ({ ...prev, [field.key]: value })),
    placeholder: field.placeholder,
    autoComplete: "off",
    spellCheck: false,
    disabled,
    error: verdict === "wrong" ? message : undefined,
    hint:
      verdict === "unsure" ? (
        <span className="inline-flex gap-1.5 text-warn">
          <Icon name="warn" size={16} className="mt-px" />
          {message}
        </span>
      ) : cleaned ? (
        "Only the value itself is saved, without what was copied around it."
      ) : (
        field.hint
      ),
    // Password managers would offer to fill, and later save, someone else's API key.
    "data-1p-ignore": true,
    "data-lpignore": "true",
    ...(autoFocus ? { "data-autofocus": true } : {}),
  };
  return field.open ? <Input mono {...props} /> : <PasswordInput {...props} />;
}

/** One stored credential: what is there, then replace it, or paste the first one. Never shows the value. */
export function SecretFieldCard({ field, configured }: { field: ProviderField; /** The feed already works, whatever this field says. */ configured: boolean }) {
  const { busy, config, drafts, setDrafts, saveSecret } = useConfig();
  const [replacing, setReplacing] = useState(false);
  const status = config?.secrets[field.key];
  const draft = drafts[field.key] ?? "";
  const { value, verdict } = checkCredential(field.key, draft);

  if (status?.source === "env") {
    return (
      <div className="flex items-start gap-2.5 text-sm">
        <Icon name="lock" className="text-dim" />
        <div className="min-w-0">
          <p className="font-medium text-text">
            {field.label} is set in the server&apos;s environment{endsIn(status)}
          </p>
          <p className="text-[0.8125rem] text-dim">
            Read-only here. To change it, edit <code className="t-num break-all text-text">{field.key}</code> there (usually the .env file) and restart the server.
          </p>
        </div>
      </div>
    );
  }

  const editing = !status?.set || replacing || draft !== "";
  if (!editing) {
    return (
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
        <Icon name="key" className="text-dim" />
        <p className="min-w-0 flex-1 basis-40 text-text">
          <span className="font-medium">{field.label}</span> <span className="text-dim">saved{endsIn(status)}</span>
        </p>
        <Button size="sm" onClick={() => setReplacing(true)}>
          Replace
        </Button>
        {field.optional && (
          <Button size="sm" variant="quiet" disabled={busy} onClick={() => void saveSecret(field.key, "")}>
            Remove
          </Button>
        )}
      </div>
    );
  }

  const save = async () => {
    if (busy || !value) return;
    if (await saveSecret(field.key, value)) setReplacing(false);
  };
  return (
    <form
      className="flex max-w-xl flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <CredentialInput field={field} />
      {configured && !status?.set && !field.optional && (
        <p className="text-[0.8125rem] text-dim">One is already in use from the server&apos;s environment, under an older name. One saved here is used first.</p>
      )}
      <div className="flex gap-2">
        <Button type="submit" size="sm" variant={verdict === "wrong" ? "secondary" : "primary"} disabled={!value} busy={busy && value !== ""}>
          {verdict === "wrong" ? "Save it anyway" : "Save"}
        </Button>
        {(status?.set || draft !== "") && (
          <Button
            size="sm"
            variant="quiet"
            onClick={() => {
              setDrafts((prev) => ({ ...prev, [field.key]: "" }));
              setReplacing(false);
            }}
          >
            Cancel
          </Button>
        )}
      </div>
    </form>
  );
}
