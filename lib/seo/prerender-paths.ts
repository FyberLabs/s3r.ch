import { join } from "node:path";

/** Flat `path.html` assets so Workers serves bare `/path` with 200 (not 307 to `/path/`). */
export function prerenderAssetPath(pathname: string): string {
  if (pathname === "/") return join("dist", "index.html");
  return join("dist", `${pathname.replace(/^\//, "")}.html`);
}