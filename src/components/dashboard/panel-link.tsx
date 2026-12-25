"use client";

import type { ComponentProps, MouseEvent } from "react";

/** A real link that opens its panel in place. A new tab, a copied address and the keyboard all work. */
export function PanelLink({ href, onOpen, ...rest }: Omit<ComponentProps<"a">, "href" | "onClick"> & { href: string; onOpen: (href: string) => void }) {
  const open = (event: MouseEvent) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
    event.preventDefault();
    onOpen(href);
  };
  return <a href={href} onClick={open} {...rest} />;
}
