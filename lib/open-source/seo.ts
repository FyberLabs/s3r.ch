import type { OpenSourceRepo } from "@/lib/open-source/catalog";

export const SITE_ORIGIN = "https://s3r.ch";

export function canonicalUrl(pathname: string): string {
  const path = pathname.startsWith("/") ? pathname : `/${pathname}`;
  return `${SITE_ORIGIN}${path.replace(/\/+$/, "") || "/"}`;
}

export function openSourceIndexMetadata() {
  return {
    title: "Open source — s3r.ch",
    description:
      "Public repositories from the s3r-ch GitHub organization: SociACL, the s3r.ch client, shared docs, and editor tooling.",
    pathname: "/open-source",
  };
}

export function repoPageMetadata(repo: OpenSourceRepo) {
  return {
    title: `${repo.name} — open source — s3r.ch`,
    description: repo.description,
    pathname: `/open-source/${repo.slug}`,
  };
}

export function softwareSourceJsonLd(repo: OpenSourceRepo, pathname: string): Record<string, unknown> {
  const data: Record<string, unknown> = {
    "@context": "https://schema.org",
    "@type": "SoftwareSourceCode",
    name: repo.name,
    description: repo.description,
    codeRepository: repo.github,
    url: canonicalUrl(pathname),
    programmingLanguage: repo.language ?? undefined,
    license: repo.licenseUrl ?? undefined,
  };
  return data;
}

export function openGraphTags(title: string, description: string, pathname: string): string {
  const url = canonicalUrl(pathname);
  return [
    `<meta property="og:title" content="${escapeAttr(title)}">`,
    `<meta property="og:description" content="${escapeAttr(description)}">`,
    `<meta property="og:url" content="${escapeAttr(url)}">`,
    `<meta property="og:type" content="website">`,
    `<meta property="og:image" content="${escapeAttr(`${SITE_ORIGIN}/brand/og.png`)}">`,
    `<link rel="canonical" href="${escapeAttr(url)}">`,
  ].join("\n  ");
}

function escapeAttr(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;");
}

export function jsonLdScript(data: Record<string, unknown>): string {
  return `<script type="application/ld+json">${JSON.stringify(data)}</script>`;
}