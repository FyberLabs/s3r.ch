import { withSquadKey } from "./squad-owner-journal";
import { parseAgentDelegation, parseAgentRevocation } from "sociacl-ids";
import { authoritySecond } from "./identity/authority-second";
import type { SeaPair } from "./identity/sea";
import { approveSquadAgent, revokeSquadAgent, type SquadAgentEnrollment } from "./squad-agent-enrollment";

type Row = { kind: string; record: unknown };
type Snapshot = { completeThrough: number; audience: string; rows: Row[] };

export async function enrollmentPrefix(forum: string) {
  const input = JSON.stringify(["s3rch-squad-enrollment-v1", forum]);
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return Array.from(new Uint8Array(hash, 0, 16), b => b.toString(16).padStart(2, "0")).join("");
}

export function enrollmentState(snapshot: Snapshot, owner: string, noncePrefix: string,
  audience: string, evaluatedAt: number): SquadAgentEnrollment {
  if (snapshot.completeThrough !== evaluatedAt || snapshot.audience !== audience ||
      !Array.isArray(snapshot.rows)) throw Error("Wrong delegation snapshot");
  const revoked = new Set<string>();
  const grants: SquadAgentEnrollment["grants"] = [];
  for (const row of snapshot.rows) {
    if (row.kind === "revocation") {
      const parsed = parseAgentRevocation(row.record);
      if (!parsed.ok) throw Error("Invalid revocation");
      if (parsed.value.revocation.principal === owner) revoked.add(parsed.value.revocation.delegationId);
    } else {
      if (row.kind !== "delegation") throw Error("Invalid delegation row");
      const parsed = parseAgentDelegation(row.record);
      if (!parsed.ok) throw Error("Invalid delegation");
      const { id, delegation } = parsed.value;
      if (delegation.principal !== owner || delegation.audience !== audience ||
          !delegation.nonce.startsWith(noncePrefix) || delegation.issuedAt > evaluatedAt) continue;
      grants.push({ id, agent: delegation.agent, expiresAt: delegation.expiresAt,
        status: delegation.expiresAt <= evaluatedAt ? "expired" : "active" });
    }
  }
  for (const grant of grants) if (revoked.has(grant.id)) grant.status = "revoked";
  return { owner, evaluatedAt, noncePrefix, grants };
}

type Post = (operation: "snapshot" | "append", body: object) =>
  Promise<{ snapshot?: Snapshot; fence?: string; ok?: boolean }>;

export async function activeDelegations(pair: SeaPair, forum: string, audience: string, agent: string, post: Post) {
  const prefix = await enrollmentPrefix(forum);
  const evaluatedAt = await authoritySecond();
  const { snapshot, fence } = await post("snapshot", { evaluatedAt });
  if (!snapshot || typeof fence !== "string" || !/^[a-f0-9]{64}$/.test(fence)) throw Error("Missing delegation fence");
  const state = enrollmentState(snapshot, pair.pub, prefix, audience, evaluatedAt);
  const active = state.grants.filter(g => g.status === "active" && g.agent === agent);
  return { active, state, evaluatedAt, fence };
}

export async function updateDelegation(pair: SeaPair, forum: string, audience: string, agent: string,
  action: "approve" | "revoke", post: Post) {
  const { active, state, evaluatedAt, fence } = await activeDelegations(pair, forum, audience, agent, post);
  const rows = await withSquadKey(pair, forum, (_, secret, pub) => {
    const signer = { secret, pub };
    const rows: Row[] = [];
    if (action === "approve") {
      if (active.length) throw Error("Already approved");
      rows.push({ kind: "delegation", record: approveSquadAgent(signer, state, audience, agent) });
    } else {
      if (!active.length) throw Error("No active delegation");
      for (const grant of active) rows.push({ kind: "revocation", record: revokeSquadAgent(signer, state, grant.id) });
    }
    return rows;
  });
  const result = await post("append", { evaluatedAt, fence, rows });
  if (result.ok !== true) throw Error("Delegation update refused");
}
