import assert from "node:assert/strict";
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

});