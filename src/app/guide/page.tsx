import type { Metadata } from "next";
import { AuthGate } from "@/components/auth-gate";
import { Guide } from "@/components/guide/guide";

export const metadata: Metadata = { title: "Guide" };

export default function GuidePage() {
  return (
    <AuthGate>
      <Guide />
    </AuthGate>
  );
}
