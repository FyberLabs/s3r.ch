import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { prerenderAssetPath } from "../lib/seo/prerender-paths.ts";
import { PRERENDER_PATHS } from "../lib/seo/public-routes.ts";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import HomePage from "../app/page.tsx";
import FeaturesPage, { metadata as featuresMeta } from "../app/features/page.tsx";
import SecurityPage, { metadata as securityMeta } from "../app/features/security/page.tsx";
import FeedPage, { metadata as feedMeta } from "../app/feed/page.tsx";
import PrivacyPage, { metadata as privacyMeta } from "../app/privacy/page.tsx";
import TermsPage, { metadata as termsMeta } from "../app/terms/page.tsx";
import OpenSourceIndexPage, { metadata as indexMeta } from "../app/open-source/page.tsx";
import SociaclPage, { metadata as sociaclMeta } from "../app/open-source/sociacl/page.tsx";
import S3rchPage, { metadata as s3rchMeta } from "../app/open-source/s3r-ch/page.tsx";
import CopilotPage, { metadata as copilotMeta } from "../app/open-source/s3rch-copilot/page.tsx";
import DocsPage, { metadata as docsMeta } from "../app/open-source/docs/page.tsx";
import { PrerenderChrome } from "../components/PrerenderChrome.tsx";
import { repoBySlug } from "../lib/open-source/catalog.ts";
import { softwareSourceJsonLd } from "../lib/open-source/seo.ts";
import type { PrerenderRoute } from "../lib/seo/public-routes.ts";
import {
  canonicalUrl,
  jsonLdScript,
  organizationJsonLd,
  pageTitle,
  socialMetaTags,
  websiteJsonLd,
} from "../lib/seo/site.ts";

const homeDescription =
  "One network for the work behind today's media, and the real moments in between. Join s3r.ch for posts, rooms, forums, and squads with people and agents.";

const homeMeta = {
  title: pageTitle("Home"),
  description: homeDescription,
  pathname: "/",
};

const routes: PrerenderRoute[] = [
  {
    pathname: "/",
    Page: HomePage,
    meta: homeMeta,
    jsonLd: [organizationJsonLd(), websiteJsonLd()],
  },
  {
    pathname: "/features",
    Page: FeaturesPage,
    meta: { ...featuresMeta, pathname: "/features" },
  },
  {
    pathname: "/features/security",
    Page: SecurityPage,
    meta: { ...securityMeta, pathname: "/features/security" },
  },
  {
    pathname: "/feed",
    Page: FeedPage,
    meta: { ...feedMeta, pathname: "/feed" },
  },
  {
    pathname: "/privacy",
    Page: PrivacyPage,
    meta: { ...privacyMeta, pathname: "/privacy" },
  },
  {
    pathname: "/terms",
    Page: TermsPage,
    meta: { ...termsMeta, pathname: "/terms" },
  },
  {
    pathname: "/open-source",
    Page: OpenSourceIndexPage,
    meta: indexMeta,
    jsonLd: {
      "@context": "https://schema.org",
      "@type": "CollectionPage",
      name: indexMeta.title,
      description: indexMeta.description,
      url: canonicalUrl(indexMeta.pathname),
    },
  },
  {
    pathname: "/open-source/sociacl",
    Page: SociaclPage,
    meta: sociaclMeta,
    jsonLd: softwareSourceJsonLd(repoBySlug("sociacl")!, sociaclMeta.pathname),
  },
  {
    pathname: "/open-source/s3r-ch",
    Page: S3rchPage,
    meta: s3rchMeta,
    jsonLd: softwareSourceJsonLd(repoBySlug("s3r-ch")!, s3rchMeta.pathname),
  },
  {
    pathname: "/open-source/s3rch-copilot",
    Page: CopilotPage,
    meta: copilotMeta,
    jsonLd: softwareSourceJsonLd(repoBySlug("s3rch-copilot")!, copilotMeta.pathname),
  },
  {
    pathname: "/open-source/docs",
    Page: DocsPage,
    meta: docsMeta,
    jsonLd: softwareSourceJsonLd(repoBySlug("docs")!, docsMeta.pathname),
  },
];

function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function jsonLdHead(jsonLd?: Record<string, unknown> | Record<string, unknown>[]): string {
  if (!jsonLd) return "";
  const blocks = Array.isArray(jsonLd) ? jsonLd : [jsonLd];
  return blocks.map((block) => jsonLdScript(block)).join("\n  ");
}

function stripSeoHead(html: string): string {
  return html
    .replace(/^\s*<link rel="canonical"[^>]*>\n?/gm, "")
    .replace(/^\s*<meta property="og:[^"]+"[^>]*>\n?/gm, "")
    .replace(/^\s*<meta name="twitter:[^"]+"[^>]*>\n?/gm, "");
}

function renderShell(template: string, route: PrerenderRoute): string {
  const body = renderToStaticMarkup(
    createElement(PrerenderChrome, null, createElement(route.Page)),
  );
  let html = stripSeoHead(template);
  html = html.replace(/<title>[^<]*<\/title>/, `<title>${escapeHtml(route.meta.title)}</title>`);
  html = html.replace(
    /<meta name="description" content="[^"]*">/,
    `<meta name="description" content="${escapeHtml(route.meta.description)}">`,
  );
  const extraHead = [
    socialMetaTags(route.meta.title, route.meta.description, route.meta.pathname),
    jsonLdHead(route.jsonLd),
  ]
    .filter(Boolean)
    .join("\n  ");
  html = html.replace("</head>", `  ${extraHead}\n</head>`);
  html = html.replace('<div id="root"></div>', `<div id="root">${body}</div>`);
  return html;
}

function writeTrailingSlashRedirects() {
  const base = readFileSync("public/_redirects", "utf8").trimEnd();
  const rules = PRERENDER_PATHS.filter((path) => path !== "/").map(
    (path) => `${path}/ ${path} 200`,
  );
  writeFileSync("dist/_redirects", `${base}\n${rules.join("\n")}\n`);
}

function main() {
  const template = readFileSync("dist/index.html", "utf8");
  for (const route of routes) {
    const out = prerenderAssetPath(route.pathname);
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, renderShell(template, route));
    console.log("prerender", route.pathname, "→", out);
  }
  writeTrailingSlashRedirects();
}

function isEntrypoint(moduleUrl: string) {
  return Boolean(process.argv[1] && moduleUrl === pathToFileURL(resolve(process.argv[1])).href);
}

if (isEntrypoint(import.meta.url)) {
  main();
}