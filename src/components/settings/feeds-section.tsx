"use client";

import { phosphor } from "@/lib/theme";
import type { WindowKey } from "@/lib/types";
import { Action, collectorStateColor, Field, panelStyle, Toggle, wellStyle } from "./controls";
import { PROVIDER_NOTES, SOURCE_PROVIDER } from "./providers";
import { SecretFieldCard } from "./secret-field";
import type { ConfigFeed } from "./types";
import { useConfig } from "./use-config";

/** One meter: name, thresholds, limits, credentials, and how it gets data. */
function FeedCard({ feed }: { feed: ConfigFeed }) {
  const {
    busy,
    commitLimit,
    commitThreshold,
    config,
    confirmDelete,
    deleteFeed,
    ingestDrafts,
    limitDrafts,
    logUsage,
    onFeed,
    origin,
    providerStatus,
    secretFields,
    setConfirmDelete,
    setIngestDrafts,
    setLimitDrafts,
    setThresholdDrafts,
    thresholdDrafts,
    thresholdErrors,
  } = useConfig();
  const manual = feed.source === "manual";
  const usd = feed.unit === "usd";
  const providerName = SOURCE_PROVIDER[feed.source];
  const fields = providerName
    ? secretFields.filter((field) => field.provider === providerName)
    : [];
  const live = providerStatus(feed.source);
  // Prefer the server's check: some feeds need every field (Grok: key + team
  // id), others accept one of several (Cursor's user id is optional).
  const configured =
    fields.length === 0 ||
    (config?.configuredSources
      ? config.configuredSources.includes(feed.source)
      : fields.some((field) => config?.secrets[field.key]?.set));

  return (
    <div
      className="rounded-sm p-3"
      style={{ ...wellStyle, opacity: feed.enabled ? 1 : 0.55 }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3
          className="text-[13px] tracking-[0.14em]"
          style={{ color: phosphor.text, fontFamily: "var(--font-display)" }}
        >
          {feed.label || feed.short || feed.id}
        </h3>
        <div className="flex items-center gap-4">
          <Toggle
            checked={feed.enabled}
            label="ENABLED"
            onChange={(value) => onFeed(feed.id, { enabled: value })}
          />
          <Toggle
            checked={feed.ghost}
            label="GHOST"
            accent={phosphor.accent}
            onChange={(value) => onFeed(feed.id, { ghost: value })}
          />
          {manual && (
            <Toggle
              checked={feed.group === "api"}
              label="API PAGE"
              accent={phosphor.accent}
              onChange={(value) => onFeed(feed.id, { group: value ? "api" : "sub" })}
            />
          )}
          {manual &&
            (confirmDelete === feed.id ? (
              <Action tone="danger" disabled={busy} onClick={() => void deleteFeed(feed)}>
                CONFIRM DELETE
              </Action>
            ) : (
              <Action tone="quiet" disabled={busy} onClick={() => setConfirmDelete(feed.id)}>
                DELETE
              </Action>
            ))}
        </div>
      </div>
      <p className="mt-1 text-[11px] tracking-[0.16em]" style={{ color: phosphor.dim }}>
        {manual ? "MANUAL" : feed.source.toUpperCase()} · {feed.unit}
        {!manual && (
          <span className="ml-2" style={{ color: configured ? phosphor.glow : phosphor.warn }}>
            {configured
              ? "CONFIGURED"
              : fields.some((field) => config?.secrets[field.key]?.set)
                ? "INCOMPLETE"
                : "NO KEY"}
          </span>
        )}
      </p>

      {live && (
        <p className="mt-1.5 text-[11px]">
          <span className="tracking-[0.14em]" style={{ color: collectorStateColor(live.state) }}>
            {live.state === "ok" ? "LIVE" : live.state.toUpperCase()}
          </span>
          <span className="ml-2" style={{ color: phosphor.dim }}>
            {live.detail}
          </span>
        </p>
      )}

      <div className="mt-2 grid gap-2 sm:grid-cols-2">
        <Field label="LABEL" value={feed.label} onChange={(value) => onFeed(feed.id, { label: value })} />
        <Field
          label="SHORT (DEVICE)"
          value={feed.short}
          maxLength={18}
          onChange={(value) => onFeed(feed.id, { short: value })}
        />
        <div className="grid grid-cols-2 gap-2">
          {(["warnAt", "critAt"] as const).map((key) => (
            <Field
              key={key}
              label={key === "warnAt" ? "WARN %" : "CRIT %"}
              type="number"
              value={thresholdDrafts[`${feed.id}:${key}`] ?? String(feed[key])}
              onChange={(value) =>
                setThresholdDrafts((prev) => ({ ...prev, [`${feed.id}:${key}`]: value }))
              }
              onBlur={() => commitThreshold(feed, key)}
            />
          ))}
        </div>
        {usd && (
          <Field
            label="BUDGET $ (BAR SCALE)"
            type="number"
            value={limitDrafts[`${feed.id}:week`] ?? String(feed.limits.week)}
            onChange={(value) =>
              setLimitDrafts((prev) => ({ ...prev, [`${feed.id}:week`]: value }))
            }
            onBlur={() => void commitLimit(feed, "week")}
          />
        )}
      </div>

      {thresholdErrors[feed.id] && (
        <p className="mt-2 text-[12px]" style={{ color: phosphor.crit }}>
          Not saved: {thresholdErrors[feed.id]}
        </p>
      )}

      {fields.length > 0 && (
        <div className="mt-2 flex flex-col gap-2">
          {fields.map((field) => (
            <SecretFieldCard key={field.key} field={field} />
          ))}
        </div>
      )}

      {!manual && PROVIDER_NOTES[feed.source] && (
        <details className="mt-2">
          <summary className="cursor-pointer text-[11px]" style={{ color: phosphor.accent }}>
            How this feed gets data
          </summary>
          <p className="mt-1 text-[11px]" style={{ color: phosphor.dim }}>
            {PROVIDER_NOTES[feed.source]}
          </p>
        </details>
      )}

      {manual && (
        <div className="mt-2">
          <div className="grid grid-cols-3 gap-2">
            {(["hour", "day", "week"] as WindowKey[]).map((key) => (
              <Field
                key={key}
                label={`${key.toUpperCase()} LIMIT`}
                type="number"
                value={limitDrafts[`${feed.id}:${key}`] ?? String(feed.limits[key])}
                onChange={(value) =>
                  setLimitDrafts((prev) => ({ ...prev, [`${feed.id}:${key}`]: value }))
                }
                onBlur={() => void commitLimit(feed, key)}
              />
            ))}
          </div>
          <details className="mt-2">
            <summary className="cursor-pointer text-[11px]" style={{ color: phosphor.accent }}>
              How this feed gets data
            </summary>
            <p className="mt-1 text-[11px]" style={{ color: phosphor.dim }}>
              Manual feeds have no collector — your scripts push usage, and the amount counts
              against all three windows:
            </p>
            <code
              className="mt-1 block overflow-x-auto rounded-sm p-2 text-[10px]"
              style={{ background: phosphor.panel, color: phosphor.text }}
            >
              {`curl -X POST ${origin || "http://localhost:43127"}/api/ingest -H "content-type: application/json" -d '{"feedId":"${feed.id}","amount":1}'`}
            </code>
            <p className="mt-1 text-[11px]" style={{ color: phosphor.dim }}>
              If the server sets QUOTA_TOKEN, add{" "}
              <code style={{ color: phosphor.text }}>-H &quot;X-Quota-Token: &lt;token&gt;&quot;</code>.
            </p>
          </details>
          <div className="mt-2 flex items-end gap-2">
            <div className="w-28">
              <Field
                label={`LOG ${feed.unit.toUpperCase()}`}
                type="number"
                value={ingestDrafts[feed.id] ?? "1"}
                onChange={(value) => setIngestDrafts((prev) => ({ ...prev, [feed.id]: value }))}
              />
            </div>
            <Action disabled={busy} onClick={() => void logUsage(feed)}>
              LOG USAGE
            </Action>
          </div>
        </div>
      )}
    </div>
  );
}

/** The feed cards by device page, then restoring a provider or adding a manual feed. */
export function FeedsSection() {
  const {
    addManualFeed,
    busy,
    config,
    draftValid,
    feedDraft,
    feeds,
    missingSources,
    restoreProvider,
    runCollectors,
    setFeedDraft,
  } = useConfig();

  return (
    <div className="flex flex-col gap-6">
      <section className="rounded-sm p-4" style={panelStyle}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-[11px] tracking-[0.22em]" style={{ color: phosphor.accent }}>
            FEEDS
          </h2>
          <Action disabled={busy} onClick={() => void runCollectors()}>
            RUN COLLECTORS NOW
          </Action>
        </div>
        <p className="mt-1 mb-3 text-[11px]" style={{ color: phosphor.dim }}>
          Each card is one meter on the device: its name, alert thresholds, and — for live
          providers — the credential that feeds it. Disabled feeds vanish from the device and stop
          being polled; ghosted feeds still show, dim and sorted last. Collector feeds without a
          credential stay here but are dropped from the device roster and the dashboard. The two
          headings mirror the device&apos;s roster pages.
        </p>
        {(["sub", "api"] as const).map((group) => {
          const members = feeds.filter((feed) => feed.group === group);
          if (members.length === 0) return null;
          return (
            <div key={group} className="mb-3">
              <h3
                className="mb-2 text-[11px] tracking-[0.22em]"
                style={{ color: phosphor.dim, fontFamily: "var(--font-display)" }}
              >
                {group === "sub" ? "SUBSCRIPTION PAGE" : "API PAGE"}
              </h3>
              <div className="flex flex-col gap-3">{members.map((feed) => (
                  <FeedCard key={feed.id} feed={feed} />
                ))}</div>
            </div>
          );
        })}
        {feeds.length === 0 && (
          <p className="text-[12px]" style={{ color: phosphor.dim }}>
            {config === null ? "LOADING…" : "No feeds yet."}
          </p>
        )}
      </section>

      <section className="rounded-sm p-4" style={panelStyle}>
        <h2 className="text-[11px] tracking-[0.22em]" style={{ color: phosphor.accent }}>
          ADD FEED
        </h2>
        {missingSources.length > 0 && (
          <div className="mt-2 mb-3">
            <p className="text-[11px]" style={{ color: phosphor.dim }}>
              Providers missing from the roster can be restored with their defaults:
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              {missingSources.map((source) => (
                <Action key={source} disabled={busy} onClick={() => void restoreProvider(source)}>
                  RESTORE {SOURCE_PROVIDER[source].toUpperCase()}
                </Action>
              ))}
            </div>
          </div>
        )}
        <p className="mt-1 mb-3 text-[11px]" style={{ color: phosphor.dim }}>
          A manual feed is for scripts and anything without a collector — it only moves when
          something POSTs to /api/ingest. Every supported provider already has a card above; add
          its API key there and it polls itself.
        </p>
        <div className="grid gap-2 sm:grid-cols-2">
          <Field
            label="LABEL"
            value={feedDraft.label}
            placeholder="Build minutes"
            onChange={(value) => setFeedDraft((prev) => ({ ...prev, label: value }))}
          />
          <Field
            label="SHORT (DEVICE)"
            value={feedDraft.short}
            maxLength={18}
            placeholder="BUILD MIN"
            onChange={(value) => setFeedDraft((prev) => ({ ...prev, short: value }))}
          />
          <Field
            label="UNIT"
            value={feedDraft.unit}
            maxLength={8}
            onChange={(value) => setFeedDraft((prev) => ({ ...prev, unit: value }))}
          />
          <div className="flex flex-col gap-1">
            <span className="text-[11px] tracking-[0.16em]" style={{ color: phosphor.dim }}>
              DEVICE PAGE
            </span>
            <div className="flex gap-2" role="radiogroup" aria-label="Device page for the new feed">
              {(["sub", "api"] as const).map((value) => {
                const active = feedDraft.group === value;
                return (
                  <button
                    key={value}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => setFeedDraft((prev) => ({ ...prev, group: value }))}
                    className="h-8 flex-1 rounded-sm text-[11px] tracking-[0.14em] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--ring)]"
                    style={{
                      background: active ? `${phosphor.glow}22` : "transparent",
                      border: `1px solid ${active ? phosphor.glow : phosphor.line}`,
                      color: active ? phosphor.glow : phosphor.dim,
                    }}
                  >
                    {value === "sub" ? "SUBSCRIPTION" : "API"}
                  </button>
                );
              })}
            </div>
          </div>
          <div className="grid grid-cols-3 gap-2">
            {(["hour", "day", "week"] as WindowKey[]).map((key) => (
              <Field
                key={key}
                label={key.toUpperCase()}
                type="number"
                value={feedDraft[key]}
                onChange={(value) => setFeedDraft((prev) => ({ ...prev, [key]: value }))}
              />
            ))}
          </div>
        </div>
        <div className="mt-3 flex items-center gap-3">
          <Action disabled={busy || !draftValid} onClick={() => void addManualFeed()}>
            ADD MANUAL FEED
          </Action>
          <span className="text-[11px]" style={{ color: phosphor.dim }}>
            Needs a label and positive hour/day/week limits.
          </span>
        </div>
      </section>
    </div>
  );
}
