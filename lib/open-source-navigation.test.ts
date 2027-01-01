import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

describe("prerendered client navigation", () => {
  it("uses full document loads for build-time HTML routes", () => {
    const main = readFileSync(new URL("../main.tsx", import.meta.url), "utf8");
    assert.match(main, /isPrerenderedPath/);
    assert.match(
      main,
      /isPrerenderedPath\(url\.pathname\) \|\| isPrerenderedPath\(location\.pathname\)/,
    );
  });

  it("keeps the home route key compatible with the page glob", () => {
    const main = readFileSync(new URL("../main.tsx", import.meta.url), "utf8");
    assert.match(main, /pathname\.replace\(\/\\\/\+\$\/, ""\)/);
    assert.doesNotMatch(main, /pages\["\.\/app" \+ normalizedPath/);
  });
});