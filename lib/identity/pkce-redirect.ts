// Match the s3rch-web declaration in Infra #5286 and controlplane-keycloak #103.
export const OAUTH_CLIENT_ID = "s3rch-web";
const origins = new Set(["https://test.s3r.ch", "https://s3r.ch", "https://www.s3r.ch"]);
const pages = ["/contacts", "/feed", "/feed/squad", "/forum", "/identity/devices", "/media"];
const paths = new Set(["/", ...pages.flatMap(page => [page, page + "/"])]);

export function pkceRedirect({ origin, pathname }: Pick<Location, "origin" | "pathname">) {
  if (!origins.has(origin) || !paths.has(pathname)) throw Error("Unregistered sign-in page");
  return origin + pathname;
}
