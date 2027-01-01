import { BrandProvider } from "@/components/brand";
import { SiteFooter } from "@/components/SiteFooter";
import { SiteHeader } from "@/components/SiteHeader";
import type { ReactNode } from "react";

/** Site chrome for build-time HTML prerender (no CSS module import). */
export function PrerenderChrome({ children }: { children: ReactNode }) {
  return (
    <BrandProvider>
      <SiteHeader />
      <main>{children}</main>
      <SiteFooter />
    </BrandProvider>
  );
}