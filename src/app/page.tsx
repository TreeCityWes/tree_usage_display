import { Suspense } from "react";
import { AuthGate } from "@/components/auth-gate";
import { Dashboard } from "@/components/dashboard";

export default function Home() {
  return (
    <AuthGate>
      {/* The open panel is read from the query string, which a prerendered page does not have. */}
      <Suspense>
        <Dashboard />
      </Suspense>
    </AuthGate>
  );
}
