import Link from "next/link";
import type { ReactNode } from "react";
import { BrandLogo } from "@/components/brand-logo";
import { ThemeToggle } from "@/components/theme-toggle";
import { buttonVariants } from "@/components/ui/button";
import "./docs.css";

export default function DocsLayout({ children }: { children: ReactNode }) {
  const nav = [
    ["Marketplace", "/marketplace"],
    ["My cases", "/marketplace?view=history"],
    ["My agents", "/marketplace?view=provider"],
    ["Docs", "/docs"],
  ] as const;

  return (
    <div className="shell marketplace docs-shell">
      <a href="#docs-article" className="skip-link">
        Skip to documentation
      </a>
      <header className="app-header">
        <Link href="/marketplace" className="brand">
          <BrandLogo />
        </Link>
        <nav aria-label="Main navigation">
          {nav.map(([label, href]) => (
            <Link
              key={href}
              href={href}
              className={buttonVariants({
                variant: "ghost",
                className: href === "/docs" ? "nav-item active" : "nav-item",
              })}
              aria-current={href === "/docs" ? "page" : undefined}
            >
              {label}
            </Link>
          ))}
        </nav>
        <div className="workspace-header-actions">
          <ThemeToggle />
        </div>
      </header>
      {children}
    </div>
  );
}
