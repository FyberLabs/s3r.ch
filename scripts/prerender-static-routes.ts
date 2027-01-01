import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PrerenderChrome } from "../components/PrerenderChrome.tsx";
import OpenSourceIndexPage, { metadata as indexMeta } from "../app/open-source/page.tsx";
import { repoBySlug } from "../lib/open-source/catalog.ts";
import { jsonLdScript, openGraphTags, softwareSourceJsonLd } from "../lib/open-source/seo.ts";
import SociaclPage, { metadata as sociaclMeta } from "../app/open-source/sociacl/page.tsx";
import S3rchPage, { metadata as s3rchMeta } from "../app/open-source/s3r-ch/page.tsx";
import CopilotPage, { metadata as copilotMeta } from "../app/open-source/s3rch-copilot/page.tsx";
import DocsPage, { metadata as docsMeta } from "../app/open-source/docs/page.tsx";

type Route = {
  pathname: string;
  Page: () => ReturnType<typeof OpenSourceIndexPage>;
  meta: { title: string; description: string; pathname: string };
  jsonLd?: Record<string, unknown>;
};

const routes: Route[] = [
  {
    pathname: "/open-source",
    Page: OpenSourceIndexPage,
    meta: indexMeta,
    jsonLd: {
      "@context": "https://schema.org",
      "@type": "CollectionPage",
      name: indexMeta.title,
      description: indexMeta.description,
      url: "https://s3r.ch/open-source",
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

function renderShell(template: string, route: Route): string {
  const body = renderToStaticMarkup(
    createElement(PrerenderChrome, null, createElement(route.Page)),
  );
  let html = template;
  html = html.replace(/<title>[^<]*<\/title>/, `<title>${escapeHtml(route.meta.title)}</title>`);
  html = html.replace(
    /<meta name="description" content="[^"]*">/,
    `<meta name="description" content="${escapeHtml(route.meta.description)}">`,
  );
  const extraHead = [
    openGraphTags(route.meta.title, route.meta.description, route.meta.pathname),
    route.jsonLd ? jsonLdScript(route.jsonLd) : "",
  ]
    .filter(Boolean)
    .join("\n  ");
  html = html.replace("</head>", `  ${extraHead}\n</head>`);
  html = html.replace('<div id="root"></div>', `<div id="root">${body}</div>`);
  return html;
}

function main() {
  const template = readFileSync("dist/index.html", "utf8");
  for (const route of routes) {
    const out = join("dist", route.pathname.replace(/^\//, ""), "index.html");
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, renderShell(template, route));
    console.log("prerender", route.pathname, "→", out);
  }
}

main();