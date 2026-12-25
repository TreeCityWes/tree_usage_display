import type { Metadata } from "next";
import { AuthGate } from "@/components/auth-gate";
import { AppShell } from "@/components/site-nav";
import { ButtonLink, Card, EmptyState } from "@/components/ui";

export const metadata: Metadata = { title: "Insights" };

export default function InsightsPage() {
  return (
    <AuthGate>
      <AppShell active="insights" heading="Insights">
        <Card>
          <EmptyState icon="chart" title="Nothing to show yet" action={<ButtonLink href="/" icon="gauge">Go to the dashboard</ButtonLink>}>
            This page will show how your usage changes over time. Until then, the dashboard has the current readings.
          </EmptyState>
        </Card>
      </AppShell>
    </AuthGate>
  );
}
