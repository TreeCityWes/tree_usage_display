import type { Metadata } from "next";
import { AuthGate } from "@/components/auth-gate";
import { AppShell } from "@/components/site-nav";
import { ButtonLink, Card, EmptyState } from "@/components/ui";

export const metadata: Metadata = { title: "Guide" };

export default function GuidePage() {
  return (
    <AuthGate>
      <AppShell active="guide" heading="Guide">
        <Card>
          <EmptyState icon="book" title="The guide is on its way" action={<ButtonLink href="/config" icon="sliders">Go to settings</ButtonLink>}>
            This page will explain what each number means and how to connect your plans. Until then, each setting carries its own note.
          </EmptyState>
        </Card>
      </AppShell>
    </AuthGate>
  );
}
