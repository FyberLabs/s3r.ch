import assert from "node:assert/strict";
import test from "node:test";
import { FORUM_AUTHORITY_CONFIG } from "./identity/forum-authority";

const config = {
  authorityEndpoint: "/api/squad/authority",
  statementEndpoint: "/api/squad/statement",
  sessionBase: "/api/identity/sea",
  origin: "https://s3r.ch",
  config: FORUM_AUTHORITY_CONFIG,
  squad: { forumId: "forum_fixture", owner: "owner.fixture", label: "Fixture" },
};

test("room authority config loader rejects stale pilot endpoints", async () => {
  const { loadRoomAuthorityConfig } = await import("./room-authority-config");
  const fetcher = async (url: string) => new Response(JSON.stringify({ config }), {
    status: url.endsWith("/api/squad/client-config") ? 200 : 404,
    headers: { "content-type": "application/json" },
  });
  const loaded = await loadRoomAuthorityConfig(fetcher as typeof fetch);
  assert.equal(loaded?.authorityEndpoint, "/api/squad/authority");
  assert.equal(loaded?.statementEndpoint, "/api/squad/statement");
});

test("room authority config accepts null squad for create", async () => {
  const { squadForumClientConfig } = await import("./squad-forum-client-config");
  const { loadRoomAuthorityConfig } = await import("./room-authority-config");
  const payload = squadForumClientConfig("https://s3r.ch", null);
  const fetcher = async (url: string) => new Response(JSON.stringify({ config: payload }), {
    status: url.endsWith("/api/squad/client-config") ? 200 : 404,
    headers: { "content-type": "application/json" },
  });
  const loaded = await loadRoomAuthorityConfig(fetcher as typeof fetch);
  assert.equal(loaded?.squad, null);
  assert.equal(loaded?.origin, "https://s3r.ch");
});

test("room authority starts from squad forum client config", async () => {
  const { squadForumClientConfig } = await import("./squad-forum-client-config");
  const { loadRoomAuthorityConfig } = await import("./room-authority-config");
  const squad = { forumId: "forum_fixture_owner_a", owner: "x.y", label: "Fixture" };
  const payload = squadForumClientConfig("https://s3r.ch", squad);
  const fetcher = async (url: string) => new Response(JSON.stringify({ config: payload }), {
    status: url.endsWith("/api/squad/client-config") ? 200 : 404,
    headers: { "content-type": "application/json" },
  });
  const loaded = await loadRoomAuthorityConfig(fetcher as typeof fetch);
  assert.equal(loaded?.squad?.forumId, squad.forumId);
  assert.equal(loaded?.origin, "https://s3r.ch");
});