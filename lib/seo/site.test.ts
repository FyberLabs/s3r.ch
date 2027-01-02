import assert from "node:assert/strict";
import test from "node:test";
import { canonicalUrl, pageTitle } from "./site.ts";

test("canonical URLs use the apex host without trailing-slash duplicates", () => {
  assert.equal(canonicalUrl("/"), "https://s3r.ch");
  assert.equal(canonicalUrl("/feed/"), "https://s3r.ch/feed");
  assert.equal(canonicalUrl("features"), "https://s3r.ch/features");
});

test("page titles follow Page | Site", () => {
  assert.equal(pageTitle("Feed"), "Feed | s3r.ch");
});