import { createRemoteJWKSet, jwtVerify, type JWTPayload } from "jose";

export const SQUAD_SCHEDULE_AUDIENCE = "urn:fyberlabs:s3rch:test:squad-schedule";
const issuer = "https://token.actions.githubusercontent.com";
const jwks = createRemoteJWKSet(new URL(issuer + "/.well-known/jwks"), { timeoutDuration: 4_000 });

export function squadRunFromClaims(claims: JWTPayload) {
  if (claims.repository !== "FyberLabs/infra" || claims.repository_id !== "1170063982" ||
      claims.sub !== "repo:FyberLabs/infra:ref:refs/heads/main" || claims.ref !== "refs/heads/main" ||
      claims.event_name !== "schedule" || claims.run_attempt !== "1" ||
      claims.workflow_ref !== "FyberLabs/infra/.github/workflows/nightly-integration.yml@refs/heads/main" ||
      claims.job_workflow_ref !== "FyberLabs/infra/.github/workflows/nightly-batch.yml@refs/heads/main" ||
      typeof claims.run_id !== "string" || !/^[1-9][0-9]{0,19}$/.test(claims.run_id)) return null;
  return claims.run_id;
}

export async function authenticateSquadSchedule(request: Request) {
  const token = request.headers.get("Authorization")?.match(/^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/)?.[1];
  if (!token || token.length > 12_288) return null;
  try {
    const { payload } = await jwtVerify(token, jwks, {
      issuer, audience: SQUAD_SCHEDULE_AUDIENCE, algorithms: ["RS256"], requiredClaims: ["iat", "exp"], maxTokenAge: "5 minutes",
    });
    return squadRunFromClaims(payload);
  } catch {
    return null;
  }
}
