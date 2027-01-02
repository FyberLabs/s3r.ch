# SEO and social discovery

Public marketing routes ship crawler-ready HTML from the static build. Direct visits
and `/open-source` links load that HTML with canonical URLs, Open Graph tags, Twitter
cards, and JSON-LD aligned to the visible page. Other in-app links keep client-side
routing so signed-in state is preserved across marketing pages.

## Build

`npm run build` runs `scripts/write-sitemap.ts` before Vite bundles assets, then
`scripts/prerender-static-routes.ts` after the client bundle. The prerender step
server-renders each path in `lib/seo/public-routes.ts` into `dist/<path>.html`
(or `dist/index.html` for `/`) with a self-referencing canonical on the apex host
`dist/_redirects` adds `200` rewrites from trailing-slash URLs to the bare path so
OAuth callback and crawler URLs stay equivalent. Workers Assets uses
`html_handling: drop-trailing-slash` (see `edge/wrangler.jsonc`; Infra worker
configs should match) so bare paths such as `/feed` return `200` without a redirect.
`https://s3r.ch`, Open Graph and Twitter tags, and route-specific JSON-LD. The
homepage adds `Organization` and `WebSite` JSON-LD for Fyber Labs TN LLC.

`public/sitemap.xml` is generated at build time with `<lastmod>` for every
prerendered URL. `public/robots.txt` allows crawlers and points at the sitemap.

## IndexNow

The IndexNow key lives at `/fd36ace81eec6d6a1a6a16da6515961e.txt` (see
`lib/seo/indexnow.ts`). After production Workers Assets promotion, run
`.github/workflows/s3rch-production-indexnow.yml` with the deployed tag, or invoke
`node scripts/indexnow-notify.mjs` from that tag. Infra operators may append the
same command after `scripts/s3rch_assets.py promote` in
`s3rch-production-assets.yml`; the step must use `continue-on-error: true`.

## Maintenance

When a new public marketing route should be indexed, add its path to
`PRERENDER_PATHS`, export page metadata from `app/**/page.tsx`, extend the
prerender route table, and re-read copy rules in hypermesh-docs `voice.md`.