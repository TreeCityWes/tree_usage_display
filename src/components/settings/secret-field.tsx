"use client";

import { phosphor } from "@/lib/theme";
import { Action, Field, Toggle, wellStyle } from "./controls";
import { FLAG_SECRET_KEYS } from "./providers";
import type { SecretField } from "./types";
import { useConfig } from "./use-config";

/** One credential: status, then a paste box, or a toggle for the on/off opt-ins. */
export function SecretFieldCard({ field }: { field: SecretField }) {
  const { busy, config, drafts, setDrafts, saveSecret } = useConfig();
  const status = config?.secrets[field.key];
  const fromEnv = status?.source === "env";
  const draft = drafts[field.key] ?? "";
  // CLAUDE_USAGE / CODEX_USAGE / GROK_USAGE / ANTIGRAVITY_USAGE are on/off opt-ins, not
  // credentials — a masked password field asking for a "1" is the wrong control.
  const isFlag = FLAG_SECRET_KEYS.includes(field.key);
  const flagLabel =
    field.key === "CODEX_USAGE"
      ? "READING THE LOCAL CODEX LOGIN"
      : field.key === "GROK_USAGE"
        ? "READING THE LOCAL GROK LOGIN"
        : field.key === "ANTIGRAVITY_USAGE"
          ? "RUNNING THE LOCAL AGY /USAGE"
          : "READING THE LOCAL CLAUDE CODE LOGIN";
  return (
    <div className="rounded-sm p-2.5" style={wellStyle}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="text-[11px]" style={{ color: phosphor.dim }}>
          {field.key}
        </span>
        <span className="text-[11px]" style={{ color: status?.set ? phosphor.glow : phosphor.dim }}>
          {status?.set ? (isFlag ? "on" : `set ${status.hint}`) : isFlag ? "off" : "not set"}
          {fromEnv ? " · env" : ""}
        </span>
      </div>
      <p className="mt-1 text-[11px]" style={{ color: phosphor.dim }}>
        {field.hint}
      </p>
      {isFlag ? (
        <div className="mt-2">
          <Toggle
            checked={Boolean(status?.set)}
            disabled={busy || fromEnv}
            label={status?.set ? flagLabel : "OPT IN"}
            onChange={(value) => void saveSecret(field.key, value ? "1" : "")}
          />
        </div>
      ) : (
        <div className="mt-2 flex items-end gap-2">
          <div className="flex-1">
            <Field
              label={status?.set ? "REPLACE VALUE" : "PASTE VALUE"}
              type="password"
              value={draft}
              placeholder={fromEnv ? "set in the environment" : "paste value"}
              onChange={(value) => setDrafts((prev) => ({ ...prev, [field.key]: value }))}
            />
          </div>
          <Action
            disabled={busy || fromEnv || !draft.trim()}
            onClick={() => void saveSecret(field.key, draft.trim())}
          >
            SAVE
          </Action>
          <Action
            tone="quiet"
            disabled={busy || status?.source !== "file"}
            onClick={() => void saveSecret(field.key, "")}
          >
            CLEAR
          </Action>
        </div>
      )}
      {fromEnv && (
        <p className="mt-1 text-[11px]" style={{ color: phosphor.warn }}>
          Set in the server environment — the env value wins, so edits here would have no
          effect. Change it in .env and restart.
        </p>
      )}
    </div>
  );
}
