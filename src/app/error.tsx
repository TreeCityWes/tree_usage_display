"use client";

import { useEffect } from "react";
import { Button, ButtonLink, CopyButton, Disclosure, EmptyState } from "@/components/ui";

export default function ErrorPage({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => console.error(error), [error]);
  const digest = typeof error === "object" && error && "digest" in error ? String(error.digest) : "";
  const detail = [error instanceof Error ? error.message : String(error), digest && `Reference ${digest}`].filter(Boolean).join("\n");
  return (
    <main className="mx-auto flex w-full max-w-lg flex-1 flex-col justify-center p-4">
      <h1 className="sr-only">Something went wrong</h1>
      <EmptyState
        icon="crit"
        title="This page stopped working"
        action={
          <>
            <Button variant="primary" icon="refresh" onClick={() => retry()}>
              Try again
            </Button>
            <ButtonLink href="/">Go to the dashboard</ButtonLink>
          </>
        }
      >
        Your readings and settings are safe on the server. Trying again usually fixes it.
      </EmptyState>
      <Disclosure title="Technical details">
        <pre className="t-num text-sm break-words whitespace-pre-wrap text-dim">{detail}</pre>
        <CopyButton value={detail} label="Copy details" className="mt-3" />
      </Disclosure>
    </main>
  );
}
