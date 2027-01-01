import { writeFileSync } from "node:fs";
import { PRERENDER_PATHS } from "../lib/seo/public-routes.ts";
import { canonicalUrl } from "../lib/seo/site.ts";

function lastMod(): string {
  const fromEnv = process.env.SITEMAP_LASTMOD?.trim();
  if (fromEnv && /^\d{4}-\d{2}-\d{2}$/.test(fromEnv)) return fromEnv;
  return new Date().toISOString().slice(0, 10);
}

function main() {
  const mod = lastMod();
  const urls = PRERENDER_PATHS.map(
    (path) => `  <url><loc>${canonicalUrl(path)}</loc><lastmod>${mod}</lastmod></url>`,
  );
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.join("\n")}
</urlset>
`;
  writeFileSync("public/sitemap.xml", xml);
  console.log("wrote sitemap.xml with", PRERENDER_PATHS.length, "urls, lastmod", mod);
}

main();