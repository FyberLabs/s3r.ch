import {
  OG_IMAGE,
  canonicalUrl,
  organizationJsonLd,
  websiteJsonLd,
} from "@/lib/seo/site";

function setMeta(name: string, content: string, property = false) {
  const selector = property ? `meta[property="${name}"]` : `meta[name="${name}"]`;
  let el = document.querySelector<HTMLMetaElement>(selector);
  if (!el) {
    el = document.createElement("meta");
    if (property) el.setAttribute("property", name);
    else el.setAttribute("name", name);
    document.head.append(el);
  }
  el.content = content;
}

function setCanonical(href: string) {
  let link = document.querySelector<HTMLLinkElement>('link[rel="canonical"]');
  if (!link) {
    link = document.createElement("link");
    link.rel = "canonical";
    document.head.append(link);
  }
  link.href = href;
}

/** Keep canonical, social, and homepage JSON-LD aligned after SPA route changes. */
export function syncPublicSeoHead(meta: { title: string; description: string; pathname: string }) {
  const path = meta.pathname.replace(/\/+$/, "") || "/";
  const url = canonicalUrl(path);
  setCanonical(url);
  setMeta("og:title", meta.title, true);
  setMeta("og:description", meta.description, true);
  setMeta("og:url", url, true);
  setMeta("og:type", "website", true);
  setMeta("og:image", OG_IMAGE, true);
  setMeta("twitter:card", "summary_large_image");
  setMeta("twitter:title", meta.title);
  setMeta("twitter:description", meta.description);
  setMeta("twitter:image", OG_IMAGE);

  for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
    script.remove();
  }
  if (path === "/") {
    for (const block of [organizationJsonLd(), websiteJsonLd()]) {
      const script = document.createElement("script");
      script.type = "application/ld+json";
      script.textContent = JSON.stringify(block);
      document.head.append(script);
    }
  }
}