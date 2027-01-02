# Open-source discovery pages

Static HTML overview pages under `/open-source` list every public repository in the
[s3r-ch GitHub organization](https://github.com/s3r-ch). Copy and metadata are
authored in `lib/open-source/catalog.ts`; the site does not call the GitHub API at
runtime.

## Build

`npm run build` runs `scripts/prerender-static-routes.ts` after Vite bundles the
client. That script server-renders each open-source route into `dist/<path>/index.html`
with title, description, canonical URL, Open Graph tags, and JSON-LD. Cloudflare
Workers Assets serves those files before the SPA fallback.

`public/robots.txt` allows crawlers and points at `public/sitemap.xml`, which lists
the open-source URLs alongside other public marketing routes. `public/llms.txt` and
`public/llms-full.txt` link the same paths for model-oriented discovery.

Client-side routing in `main.tsx` does not intercept clicks when the current or
target path is under `/open-source`, so each visit loads the prerendered HTML and
its canonical URL, Open Graph tags, and JSON-LD stay aligned with the visible page.

## Maintenance

When a new public repository joins the organization, add it to `OPEN_SOURCE_REPOS`,
create `app/open-source/<slug>/page.tsx`, extend the prerender route table, sitemap,
`check-assets.mjs`, and the llms notes. Re-read each upstream README and LICENSE;
landing copy describes only the features and statistics supported by those sources.