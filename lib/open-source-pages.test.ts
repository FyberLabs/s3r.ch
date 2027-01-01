import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { describe, it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import OpenSourceIndexPage from "../app/open-source/page.tsx";
import SociaclPage from "../app/open-source/sociacl/page.tsx";
import { OPEN_SOURCE_REPOS } from "./open-source/catalog.ts";

describe("open-source discovery pages", () => {
  it("lists every catalog repo on the index", () => {
    const html = renderToStaticMarkup(createElement(OpenSourceIndexPage));
    for (const repo of OPEN_SOURCE_REPOS) {
      assert.match(html, new RegExp(repo.name.replace(".", "\\.")));
      assert.match(html, new RegExp(`/open-source/${repo.slug}`));
    }
    assert.match(html, /s3r\.ch is the social surface/);
  });

  it("renders SociACL with documentation links and no internal vocabulary", () => {
    const html = renderToStaticMarkup(createElement(SociaclPage));
    const lower = html.toLowerCase();
    assert.match(html, /SociACL/);
    assert.match(html, /Check/);
    assert.match(html, /github\.com\/s3r-ch\/SociACL/);
    for (const term of ["panopticon", "path b", "tennessee", "receipt", "lifecycle"]) {
      assert.equal(lower.includes(term), false, term);
    }
  });

  it("ships prerendered HTML with body copy after build", () => {
    for (const path of [
      "dist/open-source/index.html",
      "dist/open-source/sociacl/index.html",
      "dist/open-source/s3r-ch/index.html",
    ]) {
      assert.ok(statSync(path).size > 500, path);
      const html = readFileSync(path, "utf8");
      assert.match(html, /application\/ld\+json/);
      assert.match(html, /rel="canonical"/);
      assert.match(html, /id="root"/);
      assert.doesNotMatch(html, /<div id="root"><\/div>/);
    }
    const sociacl = readFileSync("dist/open-source/sociacl/index.html", "utf8");
    assert.match(sociacl, /Grants come from relationships/);
    const index = readFileSync("dist/open-source/index.html", "utf8");
    assert.match(index, /Open source<\/h1>/);
  });

  it("publishes robots and sitemap with open-source URLs", () => {
    const robots = readFileSync("dist/robots.txt", "utf8");
    assert.match(robots, /Allow: \//);
    assert.match(robots, /sitemap\.xml/i);
    const sitemap = readFileSync("dist/sitemap.xml", "utf8");
    assert.match(sitemap, /<loc>https:\/\/s3r\.ch\/open-source<\/loc>/);
    assert.match(sitemap, /<loc>https:\/\/s3r\.ch\/open-source\/sociacl<\/loc>/);
  });
});