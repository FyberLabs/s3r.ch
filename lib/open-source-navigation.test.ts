import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

describe("open-source client navigation", () => {
  it("uses full document loads for routes under /open-source", () => {
    const main = readFileSync(new URL("../main.tsx", import.meta.url), "utf8");
    assert.match(main, /isOpenSourcePath/);
    assert.match(main, /isOpenSourcePath\(url\.pathname\) \|\| isOpenSourcePath\(location\.pathname\)/);
  });

  it("keeps the home route key compatible with the page glob", () => {
    const main = readFileSync(new URL("../main.tsx", import.meta.url), "utf8");
    assert.match(main, /pathname\.replace\(\/\\\/\+\$\/, ""\)/);
    assert.doesNotMatch(main, /pages\["\.\/app" \+ normalizedPath/);
  });
});