/** Test-only ACL fetch wiring for session principal resolution (not imported by production routes). */
import type { TestContext } from "node:test";
import type { ForumAuthoritySnapshot } from "./forum-authority";
import { resetProductionForumAuthorityForTests } from "./forum-authority-runtime.test-helpers";
import { installTestRuntimeFloorStore } from "./forum-authority.test-helpers";
import { resetSquadForumServerCacheForTests } from "../squad-forum-server.test-helpers";

const ACL_ORIGIN = "https://api.test.hyperme.sh";
const ACL_TENANT = "01234567-89ab-cdef-0123-456789abcdef";
const ACL_SCOPE = "forum";
const ACL_KEY = "test-statement-key";

/** Pin wall-clock reads for ACL/session contract tests; never set test env in production runtime. */
export function withPinnedWallClockSeconds<T>(
  t: TestContext,
  atSeconds: number,
  run: () => T | Promise<T>,
): Promise<T> {
  t.mock.timers.enable({ apis: ["Date", "setInterval", "setTimeout"], now: atSeconds * 1000 });
  return Promise.resolve(run()).finally(() => {
    t.mock.timers.reset();
  });
}

export function applySessionPrincipalAclEnv(marker = ACL_KEY) {
  process.env.S3RCH_SESSION_SIGNING_KEY = process.env.S3RCH_SESSION_SIGNING_KEY ?? "s".repeat(40);
  process.env.S3RCH_AUTHORITY_BACKEND = "acl";
  process.env.S3RCH_SITE_ORIGIN = "https://test.s3r.ch";
  process.env.S3RCH_STATEMENT_SOURCE_ORIGIN = ACL_ORIGIN;
  process.env.S3RCH_STATEMENT_SOURCE_TENANT_ID = ACL_TENANT;
  process.env.S3RCH_STATEMENT_SOURCE_SCOPE = ACL_SCOPE;
  process.env.S3RCH_SERVICE_CREDENTIAL = marker;
  process.env.S3RCH_IDENTITY_REPLAY_BACKEND = "spanopticon";
  process.env.S3RCH_IDENTITY_REPLAY_ORIGIN = ACL_ORIGIN;
  process.env.S3RCH_IDENTITY_REPLAY_TENANT_ID = ACL_TENANT;
  resetSquadForumServerCacheForTests();
  resetProductionForumAuthorityForTests();
  installTestRuntimeFloorStore();
}

export function installAclSnapshotFetch(
  snapshot: ForumAuthoritySnapshot,
  fetcher: typeof fetch = globalThis.fetch,
): () => void {
  resetSquadForumServerCacheForTests();
  const previous = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const target = String(url);
    if (target.endsWith("/api/v1/acl/sociacl/statements/forum/snapshot")) {
      let evaluatedAt = snapshot.completeThrough;
      if (init?.body) {
        try {
          const body = JSON.parse(String(init.body)) as { evaluatedAt?: number };
          if (typeof body.evaluatedAt === "number") evaluatedAt = body.evaluatedAt;
        } catch {
          // Ignore malformed harness bodies.
        }
      }
      return Response.json({
        snapshot: {
          ...snapshot,
          completeThrough: evaluatedAt,
          history: { ...snapshot.history, completeThrough: evaluatedAt },
        },
        fence: "a".repeat(64),
      });
    }
    if (target.includes("/api/v1/storage/replays/")) {
      return new Response(null, { status: 204 });
    }
    return fetcher(url, init);
  };
  return () => {
    globalThis.fetch = previous;
    resetSquadForumServerCacheForTests();
    resetProductionForumAuthorityForTests();
  };
}

export function rotationSnapshot(
  principal: string,
  rotation: unknown,
  at: number,
): ForumAuthoritySnapshot {
  return {
    completeThrough: at,
    rows: [],
    history: {
      completeThrough: at,
      links: [],
      accounts: [{ principal, rotations: [rotation], revocations: [], genesisEpubBindings: [] }],
    },
  };
}

export function stablePrincipalSnapshot(principal: string, at: number): ForumAuthoritySnapshot {
  return stablePrincipalsSnapshot([principal], at);
}

export function stablePrincipalsSnapshot(principals: readonly string[], at: number): ForumAuthoritySnapshot {
  return {
    completeThrough: at,
    rows: [],
    history: {
      completeThrough: at,
      links: [],
      accounts: principals.map((principal) => ({
        principal,
        rotations: [],
        revocations: [],
        genesisEpubBindings: [],
      })),
    },
  };
}