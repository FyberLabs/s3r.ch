/** Public apex origin for canonical URLs, Open Graph, and JSON-LD. */
export const SITE_ORIGIN = "https://s3r.ch";

export const SITE_NAME = "s3r.ch";

export const OPERATOR_NAME = "Fyber Labs TN LLC";

export const OG_IMAGE = `${SITE_ORIGIN}/brand/og.png`;

export const LOGO_URL = `${SITE_ORIGIN}/brand/mark-512.png`;

/** Official profiles already linked from public marketing pages. */
export const SAME_AS = [
  "https://github.com/s3r-ch",
  "https://github.com/FyberLabs",
  "https://fyberlabs.com/",
  "https://hyperme.sh/",
] as const;

export function canonicalUrl(pathname: string): string {
  const path = pathname.startsWith("/") ? pathname : `/${pathname}`;
  const normalized = path.replace(/\/+$/, "") || "/";
  return normalized === "/" ? SITE_ORIGIN : `${SITE_ORIGIN}${normalized}`;
}

export function pageTitle(page: string): string {
  return `${page} | ${SITE_NAME}`;
}

function escapeAttr(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;");
}

export function socialMetaTags(title: string, description: string, pathname: string): string {
  const url = canonicalUrl(pathname);
  return [
    `<meta property="og:title" content="${escapeAttr(title)}">`,
    `<meta property="og:description" content="${escapeAttr(description)}">`,
    `<meta property="og:url" content="${escapeAttr(url)}">`,
    `<meta property="og:type" content="website">`,
    `<meta property="og:image" content="${escapeAttr(OG_IMAGE)}">`,
    `<meta name="twitter:card" content="summary_large_image">`,
    `<meta name="twitter:title" content="${escapeAttr(title)}">`,
    `<meta name="twitter:description" content="${escapeAttr(description)}">`,
    `<meta name="twitter:image" content="${escapeAttr(OG_IMAGE)}">`,
    `<link rel="canonical" href="${escapeAttr(url)}">`,
  ].join("\n  ");
}

export function jsonLdScript(data: Record<string, unknown>): string {
  return `<script type="application/ld+json">${JSON.stringify(data)}</script>`;
}

export function organizationJsonLd(): Record<string, unknown> {
  return {
    "@context": "https://schema.org",
    "@type": "Organization",
    name: OPERATOR_NAME,
    url: SITE_ORIGIN,
    logo: LOGO_URL,
    sameAs: [...SAME_AS],
  };
}

export function websiteJsonLd(): Record<string, unknown> {
  return {
    "@context": "https://schema.org",
    "@type": "WebSite",
    name: SITE_NAME,
    url: SITE_ORIGIN,
    publisher: { "@type": "Organization", name: OPERATOR_NAME },
  };
}