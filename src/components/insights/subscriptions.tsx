"use client";

import { useCallback, useState } from "react";
import { Button, Card, CardHeader, Input } from "@/components/ui";
import { monthlyPrice } from "@/lib/subscription-price";
import type { SubscriptionReport } from "@/lib/subscriptions";
import { usePolling } from "./use-insights";

type Plan = SubscriptionReport["plans"][number];

function PriceEditor({ plan, saved }: { plan: Plan; saved: () => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  if (draft === null) return (
    <Button size="sm" onClick={() => setDraft(plan.cents === null ? "" : (plan.cents / 100).toFixed(2))}
      aria-label={`Edit monthly price for ${plan.label}`}>
      {plan.cents === null ? "Add price" : monthlyPrice(plan.cents) + "/mo"}
    </Button>
  );

  async function submit(value: string) {
    if (value && !/^\d{1,6}(\.\d{1,2})?$/.test(value)) {
      setError("Enter a USD amount with up to two decimal places.");
      return;
    }
    setBusy(true);
    try {
      const res = await fetch("/api/config", {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ feeds: [{ id: plan.id, monthlyCents: value ? Math.round(Number(value) * 100) : null }] }),
      });
      if (!res.ok) throw new Error();
      setDraft(null);
      setError("");
      saved();
    } catch {
      setError("Could not save the price. Check your sign-in and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="flex flex-wrap items-end gap-2" onSubmit={e => { e.preventDefault(); void submit(draft.trim()); }}>
      <Input label={`${plan.label} monthly USD`} value={draft} onValueChange={setDraft} disabled={busy}
        inputMode="decimal" placeholder="Leave blank to clear" error={error} />
      <Button size="sm" type="submit" variant="primary" busy={busy}>{draft.trim() ? "Save" : "Clear"}</Button>
      <Button size="sm" disabled={busy} onClick={() => { setDraft(null); setError(""); }}>Cancel</Button>
    </form>
  );
}

export function Subscriptions() {
  const [report, setReport] = useState<SubscriptionReport | null>(null);
  const [error, setError] = useState(false);
  const [revision, setRevision] = useState(0);
  const refresh = useCallback(() => setRevision(n => n + 1), []);
  const load = useCallback(async (signal: AbortSignal) => {
    void revision;
    try {
      const response = await fetch("/api/subscriptions", { cache: "no-store", signal });
      if (response.status === 401 || response.status === 403) {
        setReport(null);
        setError(false);
        return;
      }
      if (!response.ok) throw new Error();
      const data = await response.json();
      if (!signal.aborted) { setReport(data); setError(false); }
    } catch {
      if (!signal.aborted) setError(true);
    }
  }, [revision]);
  usePolling(load, 300_000);
  if (error) return <Card>Subscription report unavailable. <Button size="sm" onClick={refresh}>Retry</Button></Card>;
  if (!report?.plans.length) return null;
  return (
    <Card>
      <CardHeader title="Subscription review" description="Compare monthly USD prices with usage. Shared meters count as one subscription." />
      <div className="my-4 flex flex-wrap items-baseline gap-x-3 rounded-md bg-well px-4 py-3">
        <strong className="text-xl tabular-nums">{report.priced ? monthlyPrice(report.totalCents) + "/mo" : "Add your monthly prices"}</strong>
        <span className="text-sm text-dim">{report.priced} of {report.plans.length} plans priced</span>
        {report.reviewCents > 0 && <span className="text-sm text-warn">{monthlyPrice(report.reviewCents)}/mo on plans to review</span>}
      </div>
      <div className="divide-y divide-line">
        {report.plans.map(plan => (
          <section key={plan.id} className="py-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-semibold">{plan.label}</h3>
              <PriceEditor plan={plan} saved={refresh} />
            </div>
            <p className={plan.review ? "text-sm text-warn" : "text-sm text-dim"}>{plan.advice}</p>
            {plan.meters.length > 0 && (
              <table className="mt-3 w-full text-right text-sm tabular-nums">
                <thead className="text-xs text-dim"><tr><th className="text-left">Limit</th><th>7d peak</th><th>Avg left at reset</th><th>Cycles</th></tr></thead>
                <tbody>{plan.meters.map((m, i) => (
                  <tr key={i}>
                    <th className="py-1 text-left font-normal">{m.label}</th>
                    <td>{m.peak === null ? "—" : Math.round(m.peak) + "%"}</td>
                    <td>{m.facts ? Math.round(m.facts.unused) + "%" : "—"}</td>
                    <td>{m.facts?.cycles ?? 0}</td>
                  </tr>
                ))}</tbody>
              </table>
            )}
          </section>
        ))}
      </div>
      <p className="border-t border-line pt-3 text-sm text-dim">
        Peaks use available readings from the last seven days. Averages use complete cycles over 90 days.
        Review a lower tier only when every meter stays below 50% with a week of coverage and at least two complete cycles each.
        Prices are user-entered and included in settings backups and optional weekly Telegram reports.
      </p>
    </Card>
  );
}
