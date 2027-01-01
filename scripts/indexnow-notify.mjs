import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const INDEXNOW_KEY = "fd36ace81eec6d6a1a6a16da6515961e";
const INDEXNOW_KEY_PATH = `/${INDEXNOW_KEY}.txt`;
const SITE_HOST = "s3r.ch";
const dryRun = process.argv.includes("--dry-run");

function locsFromSitemap(xml) {
  const out = [];
  for (const match of xml.matchAll(/<loc>([^<]+)<\/loc>/g)) {
    out.push(match[1]);
  }
  return out;
}

function assetRoot() {
  const distDir = process.env.INDEXNOW_DIST_DIR?.trim();
  if (distDir) return distDir.replace(/\/+$/, "");
  return "public";
}

async function main() {
  const root = assetRoot();
  const key = readFileSync(`${root}/${INDEXNOW_KEY}.txt`, "utf8").trim();
  assert.equal(key, INDEXNOW_KEY);
  const sitemap = readFileSync(`${root}/sitemap.xml`, "utf8");
  const urlList = locsFromSitemap(sitemap);
  assert.ok(urlList.length > 0);
  const body = {
    host: SITE_HOST,
    key,
    keyLocation: `https://${SITE_HOST}${INDEXNOW_KEY_PATH}`,
    urlList,
  };
  if (dryRun) {
    console.log("indexnow dry-run", urlList.length, "urls");
    return;
  }
  try {
    const response = await fetch("https://api.indexnow.org/indexnow", {
      method: "POST",
      headers: { "content-type": "application/json; charset=utf-8" },
      body: JSON.stringify(body),
    });
    if (!response.ok) {
      console.warn("indexnow notify failed", response.status, await response.text());
      return;
    }
    console.log("indexnow notify ok", response.status, urlList.length, "urls");
  } catch (error) {
    console.warn("indexnow notify error", error);
  }
}

void main();