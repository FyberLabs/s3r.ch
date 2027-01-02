import type { OpenSourceRepo } from "@/lib/open-source/catalog";
import {
  canonicalUrl,
  jsonLdScript,
  pageTitle,
  SITE_ORIGIN,
  socialMetaTags,
} from "@/lib/seo/site";

export { canonicalUrl, jsonLdScript, SITE_ORIGIN };

export function openSourceIndexMetadata() {
  return {
    title: pageTitle("Open source"),
    description:
      "Public repositories from the s3r-ch GitHub organization: SociACL, the s3r.ch client, shared docs, and editor tooling.",
    pathname: "/open-source",
  };
}

export function repoPageMetadata(repo: OpenSourceRepo) {
  return {
    title: pageTitle(`${repo.name} — open source`),
    description: repo.description,
    pathname: `/open-source/${repo.slug}`,
  };
}

export function softwareSourceJsonLd(repo: OpenSourceRepo, pathname: string): Record<string, unknown> {
  return {
    "@context": "https://schema.org",
    "@type": "SoftwareSourceCode",
    name: repo.name,
    description: repo.description,
    codeRepository: repo.github,
    url: canonicalUrl(pathname),
    programmingLanguage: repo.language ?? undefined,
    license: repo.licenseUrl ?? undefined,
  };
}

/** @deprecated Use socialMetaTags from @/lib/seo/site */
export function openGraphTags(title: string, description: string, pathname: string): string {
  return socialMetaTags(title, description, pathname);
}