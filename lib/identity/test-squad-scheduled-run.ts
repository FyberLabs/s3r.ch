import { importJWK, jwtVerify, type JWTPayload } from "jose";

export const SQUAD_SCHEDULE_AUDIENCE = "urn:fyberlabs:s3rch:test:squad-schedule";
const issuer = "urn:fyberlabs:infra:test:squad-scheduler";

async function scheduleKey(value: string | undefined) {
  if (!value || value.length > 2048) throw new Error("Scheduler public key unavailable");
  const { kty, crv, x, y, kid, d } = JSON.parse(value);
  const coordinate = /^[A-Za-z0-9_-]{64}$/;
  if (kty !== "EC" || crv !== "P-384" || d !== undefined ||
      typeof kid !== "string" || !kid || typeof x !== "string" || typeof y !== "string" ||
      !coordinate.test(x) || !coordinate.test(y)) throw new Error("Invalid scheduler public key");
  return { kid, key: await importJWK({ kty, crv, x, y }, "ES384") };
}

// Numeric GitHub App actor from FyberLabs/infra config/environments/production.yaml (external_ci_actor_id).
const infraSchedulerActorId = "358567353";
const batch = "FyberLabs/infra/.github/workflows/nightly-batch.yml";

function matchesBatchWorkflow(claims: JWTPayload) {
  if (claims.job_workflow_ref === batch + "@refs/heads/main") return true;
  // A relative reusable workflow comes from the same commit as its caller.
  const revision = claims.sha;
  return typeof revision === "string" && /^[a-f0-9]{40}$/.test(revision) &&
    claims.workflow_sha === revision && claims.job_workflow_sha === revision &&
    claims.job_workflow_ref === batch + "@" + revision;
}

export function squadRunFromClaims(claims: JWTPayload) {
  const scheduled = claims.event_name === "schedule" ||
    (claims.event_name === "workflow_dispatch" && claims.actor_id === infraSchedulerActorId);
  if (claims.repository !== "FyberLabs/infra" || claims.repository_id !== "1170063982" ||
      claims.sub !== "repo:FyberLabs/infra:ref:refs/heads/main" || claims.ref !== "refs/heads/main" ||
      !scheduled || claims.run_attempt !== "1" ||
      claims.workflow_ref !== "FyberLabs/infra/.github/workflows/nightly-integration.yml@refs/heads/main" ||
      !matchesBatchWorkflow(claims) ||
      typeof claims.run_id !== "string" || !/^[1-9][0-9]{0,19}$/.test(claims.run_id)) return null;
  return claims.run_id;
}

export async function authenticateSquadSchedule(request: Request, schedulerJwk: string | undefined) {
  const token = request.headers.get("Authorization")?.match(/^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/)?.[1];
  if (!token || token.length > 12_288) return null;
  try {
    const { kid, key } = await scheduleKey(schedulerJwk);
    const { payload, protectedHeader } = await jwtVerify(token, key, {
      issuer, audience: SQUAD_SCHEDULE_AUDIENCE, algorithms: ["ES384"], requiredClaims: ["iat", "exp"], maxTokenAge: "5 minutes",
    });
    return protectedHeader.kid === kid && protectedHeader.typ === "JWT" ? squadRunFromClaims(payload) : null;
  } catch {
    return null;
  }
}
