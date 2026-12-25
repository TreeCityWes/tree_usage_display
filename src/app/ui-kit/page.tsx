import type { Metadata } from "next";
import { notFound } from "next/navigation";

export const metadata: Metadata = { title: "UI kit" };

/** Every primitive under every palette, for development. `?theme=meridian-bone` opens on one. */
export default async function UiKitPage({ searchParams }: PageProps<"/ui-kit">) {
  if (process.env.NODE_ENV === "production") notFound();
  const { theme } = await searchParams;
  const { Gallery } = await import("./gallery");
  return <Gallery initial={typeof theme === "string" ? theme : undefined} />;
}
