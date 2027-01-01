"use client";

import { BrandLogo } from "@/components/BrandLogo";
import { BrandControls } from "@/components/brand";

export function SiteHeader() {
  return (
    <header className="sticky top-0 z-50 border-b border-rule bg-ground">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3">
        <a href="/" className="flex items-center">
          <BrandLogo />
        </a>
        <nav className="flex flex-wrap items-center justify-end gap-x-5 gap-y-2 text-sm text-ink-muted">
          <a href="/feed" className="hover:text-ink">
            Feed
          </a>
          <a href="/live" className="hover:text-ink">Live</a>
          <a href="/contacts" className="hover:text-ink">Contacts</a>
          <a href="/media" className="hover:text-ink">My media</a>
          <a href="/tools" className="hover:text-ink">Tools</a>
          <a href="/features" className="hover:text-ink">
            Features
          </a>
          <a href="/open-source" className="hover:text-ink">
            Open source
          </a>
          <a
            href="https://fyberlabs.com"
            target="_blank"
            rel="noopener noreferrer"
            className="hover:text-ink"
          >
            Fyber Labs
          </a>
          <BrandControls />
        </nav>
      </div>
    </header>
  );
}
