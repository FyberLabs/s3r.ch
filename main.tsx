import { createRoot } from "react-dom/client";
import RootLayout from "./app/layout";
import { syncPublicSeoHead } from "./lib/seo/client-head";

type Page = {
  default: React.ComponentType;
  metadata?: { title?: string; description?: string; robots?: {index: boolean} };
};

const pages = import.meta.glob<Page>("./app/**/page.tsx");
const root = createRoot(document.getElementById("root")!);
const description = document.querySelector<HTMLMetaElement>('meta[name="description"]')!;
const defaultDescription = description.content;
let generation = 0;

function normalizedPath(pathname: string) {
  const path = pathname.replace(/\/+$/, "");
  return path || "/";
}

function isOpenSourcePath(pathname: string) {
  const path = normalizedPath(pathname);
  return path === "/open-source" || path.startsWith("/open-source/");
}

function pageFor(pathname: string) {
  const path = pathname.replace(/\/+$/, "");
  const route = /^\/views\/[^/]+$/.test(path) ? "/saved-view" : path;
  return pages["./app" + route + "/page.tsx"];
}

async function renderPage() {
  const attempt = ++generation;
  const page = await pageFor(location.pathname)?.();
  if (attempt !== generation) return;
  const title = page?.metadata?.title ?? "s3r.ch";
  const pageDescription = page?.metadata?.description ?? defaultDescription;
  document.title = title;
  description.content = pageDescription;
  if (!isOpenSourcePath(location.pathname)) {
    syncPublicSeoHead({
      title,
      description: pageDescription,
      pathname: normalizedPath(location.pathname),
    });
  }
  document.querySelector('meta[name="robots"]')?.remove();
  if (page?.metadata?.robots?.index === false) {
    const robots = document.createElement("meta");
    robots.name = "robots";
    robots.content = "noindex,nofollow";
    document.head.append(robots);
  }
  const Content = page?.default;
  root.render(<RootLayout>{Content ? <Content key={location.pathname + location.search} /> : <h1>Page not found</h1>}</RootLayout>);
}

document.addEventListener("click", event => {
  if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey ||
      event.shiftKey || event.metaKey || !(event.target instanceof Element)) return;
  const link = event.target.closest<HTMLAnchorElement>("a[href]");
  if (!link || link.hasAttribute("download") || (link.target && link.target !== "_self")) return;
  const url = new URL(link.href, location.href);
  if (url.origin !== location.origin || !pageFor(url.pathname)) return;
  // Prerendered open-source pages ship route-specific canonical, Open Graph, and JSON-LD in HTML.
  if (isOpenSourcePath(url.pathname) || isOpenSourcePath(location.pathname)) return;
  if (url.hash && url.pathname === location.pathname && url.search === location.search) return;
  event.preventDefault();
  history.pushState(null, "", url);
  window.scrollTo(0, 0);
  void renderPage();
});
window.addEventListener("popstate", () => void renderPage());
void renderPage();
