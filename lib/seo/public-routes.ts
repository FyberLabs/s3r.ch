import type { ComponentType } from "react";

/** Paths whose HTML is prerendered at build time (must match sitemap public URLs). */
export const PRERENDER_PATHS = [
  "/",
  "/features",
  "/features/security",
  "/feed",
  "/privacy",
  "/terms",
  "/open-source",
  "/open-source/sociacl",
  "/open-source/s3r-ch",
  "/open-source/s3rch-copilot",
  "/open-source/docs",
] as const;

export type PrerenderPath = (typeof PRERENDER_PATHS)[number];

export function isPrerenderedPath(pathname: string): boolean {
  const path = pathname.replace(/\/+$/, "") || "/";
  return (PRERENDER_PATHS as readonly string[]).includes(path);
}

export type RouteMeta = {
  title: string;
  description: string;
  pathname: string;
};

export type PrerenderRoute = {
  pathname: PrerenderPath;
  Page: ComponentType;
  meta: RouteMeta;
  jsonLd?: Record<string, unknown> | Record<string, unknown>[];
};