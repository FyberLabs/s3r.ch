const sessionCookie = "__Host-s3rch-squad-session";
const challengeCookie = "__Host-s3rch-squad-challenge";
export const seaSessionCookieNames = () => [sessionCookie, challengeCookie] as const;
function readCookie(request: Request, name: string): string | null {
  const header = request.headers.get("cookie") ?? "";
  if (header.length > 16384) return null;
  const values = header.split(";").map(s => s.trim()).filter(s => s.startsWith(name + "="));
  if (values.length !== 1) return null;
  const value = values[0].slice(name.length + 1);
  return value.length <= 4096 && /^[A-Za-z0-9_.-]+$/.test(value) ? value : null;
}
export const readSeaSessionCookie = (request: Request) => readCookie(request, sessionCookie);

