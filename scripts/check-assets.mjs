import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";

const INDEXNOW_KEY = "fd36ace81eec6d6a1a6a16da6515961e";

for (const file of [
  "index.html",
  "squad-operations.js",
  "_redirects",
  "_headers",
  "version.json",
  "robots.txt",
  "sitemap.xml",
  `${INDEXNOW_KEY}.txt`,
  "open-source.html",
  "open-source/sociacl.html",
  "features.html",
  "features/security.html",
  "feed.html",
  "privacy.html",
  "terms.html",
]) {
  assert.ok(statSync("dist/" + file).size > 0);
}
for (const file of readdirSync("dist", { recursive: true })) {
  assert.doesNotMatch(file, /(^|\/)(api|node_modules|\.next|_worker\.js)(\/|$)/);
}

function assertSeoHtml(path, { title, canonical }) {
  const html = readFileSync("dist/" + path, "utf8");
  assert.match(html, /<title>/);
  if (title) assert.match(html, title);
  assert.match(html, /property="og:title"/);
  assert.match(html, /property="og:description"/);
  assert.match(html, /property="og:url"/);
  assert.match(html, /property="og:image"/);
  assert.match(html, /name="twitter:card" content="summary_large_image"/);
  assert.match(html, new RegExp(`rel="canonical" href="${canonical.replaceAll("/", "\\/")}"`));
  assert.doesNotMatch(html, /<div id="root"><\/div>/);
  return html;
}

assert.match(readFileSync("dist/_redirects", "utf8"), /\/feed\/ \/feed 200/);

const sociaclHtml = assertSeoHtml("open-source/sociacl.html", {
  canonical: "https://s3r.ch/open-source/sociacl",
});
assert.match(sociaclHtml, /Grants come from relationships/);
assert.match(sociaclHtml, /application\/ld\+json/);

assertSeoHtml("open-source.html", { canonical: "https://s3r.ch/open-source" });
const openIndex = readFileSync("dist/open-source.html", "utf8");
assert.match(openIndex, /Open source<\/h1>/);
assert.match(openIndex, /SociACL is the open possession/);

const homeHtml = assertSeoHtml("index.html", { canonical: "https://s3r.ch" });
assert.match(homeHtml, /"@type":"Organization"/);
assert.match(homeHtml, /"@type":"WebSite"/);
assert.match(homeHtml, /Fyber Labs TN LLC/);

assertSeoHtml("features.html", { canonical: "https://s3r.ch/features" });
assertSeoHtml("feed.html", { canonical: "https://s3r.ch/feed" });

const robots = readFileSync("dist/robots.txt", "utf8");
assert.match(robots, /Allow: \//);
assert.match(robots, /sitemap\.xml/i);

const sitemap = readFileSync("dist/sitemap.xml", "utf8");
assert.match(sitemap, /<lastmod>\d{4}-\d{2}-\d{2}<\/lastmod>/);
for (const loc of [
  "https://s3r.ch",
  "https://s3r.ch/features",
  "https://s3r.ch/features/security",
  "https://s3r.ch/feed",
  "https://s3r.ch/privacy",
  "https://s3r.ch/terms",
  "https://s3r.ch/open-source",
  "https://s3r.ch/open-source/sociacl",
]) {
  assert.match(sitemap, new RegExp(`<loc>${loc.replaceAll("/", "\\/")}</loc>`));
}
assert.doesNotMatch(sitemap, /\/contacts/);
assert.doesNotMatch(sitemap, /\/cart/);
assert.doesNotMatch(sitemap, /\/api/);

const indexnow = readFileSync(`dist/${INDEXNOW_KEY}.txt`, "utf8").trim();
assert.equal(indexnow, INDEXNOW_KEY);