import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";
import test from "node:test";
import { syncPublicSeoHead } from "./client-head.ts";
import { canonicalUrl, organizationJsonLd, websiteJsonLd } from "./site.ts";

function withDocument(html: string, run: () => void) {
  const dom = new JSDOM(html, { url: "https://s3r.ch/" });
  const prior = globalThis.document;
  globalThis.document = dom.window.document;
  try {
    run();
  } finally {
    globalThis.document = prior;
  }
}

test("syncPublicSeoHead replaces canonical, social tags, and removes homepage JSON-LD on inner routes", () => {
  withDocument(
    `<!DOCTYPE html><html><head>
      <link rel="canonical" href="https://s3r.ch">
      <meta property="og:url" content="https://s3r.ch">
      <meta property="og:title" content="Home | s3r.ch">
      <meta name="twitter:title" content="Home | s3r.ch">
      <script type="application/ld+json">${JSON.stringify(organizationJsonLd())}</script>
      <script type="application/ld+json">${JSON.stringify(websiteJsonLd())}</script>
    </head><body></body></html>`,
    () => {
      syncPublicSeoHead({
        title: "Feed | s3r.ch",
        description: "Public feed overview.",
        pathname: "/feed",
      });
      const feedUrl = canonicalUrl("/feed");
      assert.equal(document.querySelector('link[rel="canonical"]')?.getAttribute("href"), feedUrl);
      assert.equal(document.querySelector('meta[property="og:url"]')?.getAttribute("content"), feedUrl);
      assert.equal(document.querySelector('meta[property="og:title"]')?.getAttribute("content"), "Feed | s3r.ch");
      assert.equal(document.querySelector('meta[name="twitter:title"]')?.getAttribute("content"), "Feed | s3r.ch");
      assert.equal(document.querySelectorAll('script[type="application/ld+json"]').length, 0);
    },
  );
});

test("syncPublicSeoHead restores Organization and WebSite JSON-LD on the home route", () => {
  withDocument("<!DOCTYPE html><html><head></head><body></body></html>", () => {
    syncPublicSeoHead({
      title: "Home | s3r.ch",
      description: "Home description.",
      pathname: "/",
    });
    const blocks = [...document.querySelectorAll('script[type="application/ld+json"]')].map((node) =>
      JSON.parse(node.textContent ?? ""),
    );
    assert.equal(blocks.length, 2);
    assert.deepEqual(blocks[0], organizationJsonLd());
    assert.deepEqual(blocks[1], websiteJsonLd());
  });
});

test("main.tsx syncs SEO head during SPA navigation on marketing routes", () => {
  const main = readFileSync(new URL("../../main.tsx", import.meta.url), "utf8");
  assert.match(main, /syncPublicSeoHead/);
  assert.match(main, /!isOpenSourcePath\(location\.pathname\)/);
});