import assert from "node:assert/strict";
import {readdirSync, statSync} from "node:fs";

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
