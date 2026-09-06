"use client";

import Link from "next/link";
import { useDisplayPalette } from "@/components/display-theme";

type NavTab = "dashboard" | "settings" | "infra";

/** Shared page header: the configured display title, DASHBOARD / INFRA / SETTINGS tabs, and log out. */
export function SiteNav({ title, active }: { title: string; active: NavTab }) {
  const phosphor = useDisplayPalette();
  const tab = (href: string, key: NavTab, label: string) => {
    const current = active === key;
    return (
      <Link
        href={href}
        aria-current={current ? "page" : undefined}
        className="rounded-sm px-3 py-1.5 text-[11px] tracking-[0.2em]"
        style={{
          color: current ? phosphor.glow : phosphor.dim,
          border: `1px solid ${current ? `${phosphor.glow}55` : "transparent"}`,
          background: current ? `${phosphor.glow}0d` : "transparent",
        }}
      >
        {label}
      </Link>
    );
  };

  return (
    <header className="flex flex-wrap items-end justify-between gap-4">
      <div>
        <p
          className="font-[family-name:var(--font-chakra)] text-[11px] tracking-[0.35em]"
          style={{ color: phosphor.accent }}
        >
          COMPANION SERVER
        </p>
        <h1
          className="mt-1 font-[family-name:var(--font-chakra)] text-2xl tracking-[0.12em]"
          style={{ color: phosphor.glow }}
        >
          {title}
        </h1>
      </div>
      <nav className="flex items-center gap-1 pb-0.5">
        {tab("/", "dashboard", "DASHBOARD")}
        {tab("/infra", "infra", "INFRA")}
        {tab("/config", "settings", "SETTINGS")}
        <button
          type="button"
          onClick={() => {
            void fetch("/api/auth/logout", {
              method: "POST",
              headers: { "content-type": "application/json" },
            }).finally(() => window.location.reload());
          }}
          className="ml-2 rounded-sm px-3 py-1.5 text-[11px] tracking-[0.2em]"
          style={{ color: phosphor.dim, border: `1px solid ${phosphor.line}` }}
        >
          LOG OUT
        </button>
      </nav>
    </header>
  );
}
