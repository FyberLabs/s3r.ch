import { SignJWT, jwtVerify } from "jose";
import { sepolia } from "viem/chains";
import { matchesBrowserOrigin } from "../request-origin";
import { secretKey } from "./secret";
import { isTestSquadRole, TEST_SIGNUP_ORIGIN, TEST_SQUAD_FIXTURE, TEST_SQUAD_ROLE } from "./test-sea-signup";
import { testSquadFixtureToken } from "./test-squad-fixture-token";

export const squadWalletCookie = "__Host-s3rch-test-squad-wallet";
export const squadWalletSeconds = 300;
const audience = "s3rch-test-squad-signup";

export function readSquadSignupBinding(request: Request) {
  const value = request.headers.get(TEST_SQUAD_FIXTURE);
  const role = request.headers.get(TEST_SQUAD_ROLE);
  if (value === null && role === null) return undefined;
  const binding = testSquadFixtureToken(value ?? "");
  const now = Math.floor(Date.now() / 1000);
  if (!binding || !isTestSquadRole(role) || binding.until <= now || binding.until > now + 1800) return null;
  return { ...binding, role };
}

type Binding = NonNullable<ReturnType<typeof readSquadSignupBinding>>;

export async function issueSquadWalletSession(request: Request, binding: Binding, address: string,
  network: number, secret: string) {
  if (!matchesBrowserOrigin(request, new URL(TEST_SIGNUP_ORIGIN)) || network !== sepolia.id) return null;
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT(binding).setProtectedHeader({ alg: "HS256" }).setAudience(audience)
    .setSubject(address.toLowerCase()).setIssuedAt(now).setExpirationTime(Math.min(binding.until, now + squadWalletSeconds))
    .sign(secretKey(secret));
}

export async function readSquadWalletSession(token: string, binding: Binding, secret: string) {
  const { payload } = await jwtVerify(token, secretKey(secret), { audience, algorithms: ["HS256"] });
  if (payload.id !== binding.id || payload.until !== binding.until || payload.role !== binding.role ||
      typeof payload.sub !== "string" || !/^0x[a-f0-9]{40}$/.test(payload.sub)) return null;
  return payload.sub;
}
