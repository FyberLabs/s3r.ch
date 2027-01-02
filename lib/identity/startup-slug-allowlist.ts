/** Server-evaluated startup organization slug pack; never a NEXT_PUBLIC setting. */
export const DEFAULT_STARTUP_ORGANIZATION_SLUGS = Object.freeze(["example", "hyperme.sh"]);

const slug = (value: unknown): value is string =>
  typeof value === "string" && /^[a-z][a-z0-9.-]*$/.test(value) && value.length <= 63;

function parseStartupOrganizationSlugList(value: unknown): readonly string[] {
  if (!Array.isArray(value) || value.length < 1) throw new Error("Invalid startup organization slugs");
  const slugs: string[] = [];
  for (const entry of value) {
    if (!slug(entry) || slugs.includes(entry)) throw new Error("Invalid startup organization slug");
    slugs.push(entry);
  }
  for (const required of DEFAULT_STARTUP_ORGANIZATION_SLUGS) {
    if (!slugs.includes(required)) throw new Error("Invalid startup organization slugs");
  }
  return Object.freeze(slugs);
}

export function readStartupOrganizationSlugs(env: Record<string, string | undefined>,
  readText: (path: string) => string): readonly string[] {
  const path = env.S3RCH_STARTUP_ORGANIZATION_SLUGS_PATH;
  if (path === undefined) return DEFAULT_STARTUP_ORGANIZATION_SLUGS;
  if (typeof path !== "string" || !path.startsWith("/") || path.includes("\0")) {
    throw new Error("Invalid startup organization slugs path");
  }
  let parsed: unknown;
  try { parsed = JSON.parse(readText(path)); }
  catch { throw new Error("Invalid startup organization slugs"); }
  return parseStartupOrganizationSlugList(parsed);
}