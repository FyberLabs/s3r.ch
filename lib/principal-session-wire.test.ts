import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

const ROOT = join(import.meta.dirname, "..");

function mustInclude(path: string, needles: readonly string[]) {
  const source = readFileSync(join(ROOT, path), "utf8");
  for (const needle of needles) {
    assert.ok(source.includes(needle), `${path} missing: ${needle}`);
  }
}

test("FeedStream binds overlay identity to sessionPrincipal and mineOwnerChanged", () => {
  mustInclude("components/FeedStream.tsx", [
    "sessionPrincipal(identity)",
    "mineOwnerChanged(owner, observedOwner)",
    'key={owner ?? "signed-out"}',
    "roomPrincipal = session ? sessionPrincipal(session)",
  ]);
});

test("FeedStream presence publish filters by stable principal", () => {
  mustInclude("components/FeedStream.tsx", [
    "presencePrincipal = sessionRef.current ? sessionPrincipal(sessionRef.current)",
    "entry.address !== presencePrincipal",
  ]);
});

test("RoomPresence heartbeat uses roomPresencePrincipal", () => {
  mustInclude("components/RoomPresence.tsx", [
    "roomPresencePrincipal",
    "const sessionAddress = roomPresencePrincipal",
  ]);
  mustInclude("lib/room-presence-session.ts", [
    "return session ? sessionPrincipal(session) : null;",
  ]);
});

test("ViewRoute scopes layout to sessionPrincipal", () => {
  mustInclude("components/ViewRoute.tsx", [
    "session ? sessionPrincipal(session) : null",
  ]);
});

test("Squad page passes stable owner principal to create panel", () => {
  mustInclude("app/feed/squad/page.tsx", [
    "sessionPrincipal(session)",
    "useSquadPageSigner(session ? sessionSigningKey(session)",
    "owner={sessionPrincipal(session)}",
  ]);
});