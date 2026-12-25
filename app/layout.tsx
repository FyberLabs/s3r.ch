import { BrandProvider } from "@/components/brand";
import { SiteFooter } from "@/components/SiteFooter";
import { SiteHeader } from "@/components/SiteHeader";
import "./globals.css";

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <BrandProvider>
      <SiteHeader />
      <main>{children}</main>
      <SiteFooter />
    </BrandProvider>
  );
}
