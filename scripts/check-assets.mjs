import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";

for (const file of [
  "index.html",
  "squad-operations.js",
  "_redirects",
  "_headers",
  "version.json",
  "robots.txt",
  "sitemap.xml",
  "open-source/index.html",
  "open-source/sociacl/index.html",
]) {
  assert.ok(statSync("dist/" + file).size > 0);
}
for (const file of readdirSync("dist", {recursive:true})) {
  assert.doesNotMatch(file, /(^|\/)(api|node_modules|\.next|_worker\.js)(\/|$)/);
}

const sociaclHtml = readFileSync("dist/open-source/sociacl/index.html", "utf8");
assert.match(sociaclHtml, /Grants come from relationships/);
assert.match(sociaclHtml, /application\/ld\+json/);
assert.match(sociaclHtml, /rel="canonical"/);
assert.doesNotMatch(sociaclHtml, /<div id="root"><\/div>/);

const indexHtml = readFileSync("dist/open-source/index.html", "utf8");
assert.match(indexHtml, /Open source<\/h1>/);
assert.match(indexHtml, /SociACL is the open possession/);

const robots = readFileSync("dist/robots.txt", "utf8");
assert.match(robots, /Allow: \//);
assert.match(robots, /sitemap\.xml/i);

const sitemap = readFileSync("dist/sitemap.xml", "utf8");
assert.match(sitemap, /<loc>https:\/\/s3r\.ch\/open-source<\/loc>/);
assert.match(sitemap, /<loc>https:\/\/s3r\.ch\/open-source\/sociacl<\/loc>/);
