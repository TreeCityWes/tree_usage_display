import { ButtonLink, EmptyState } from "@/components/ui";

export default function NotFound() {
  return (
    <main className="flex flex-1 items-center justify-center p-4">
      <title>Page not found</title>
      <h1 className="sr-only">Page not found</h1>
      <EmptyState icon="search" title="There is no page at this address" action={<ButtonLink href="/" variant="primary" icon="gauge">Go to the dashboard</ButtonLink>}>
        The link may be old, or the address may have a typing mistake.
      </EmptyState>
    </main>
  );
}
