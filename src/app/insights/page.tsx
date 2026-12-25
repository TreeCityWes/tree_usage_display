import type { Metadata } from "next";
import { AuthGate } from "@/components/auth-gate";
import { Insights } from "@/components/insights/insights";

export const metadata: Metadata = { title: "Insights" };

export default function InsightsPage() {
  return (
    <AuthGate>
      <Insights />
    </AuthGate>
  );
}
