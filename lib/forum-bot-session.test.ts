import assert from "node:assert/strict";
import test from "node:test";
import { SignJWT } from "jose";
import { createSeaPair } from "./identity/sea";
import { readForumSignature } from "./forum-sign";
import { createBotSession } from "./forum-bot-session";

test("independent bot proof sends only the exchanged bearer to the forum collection", async () => {
  const pair = await createSeaPair(), origin = "https://site.example";
  const authUrl = "https://auth.example/bot", forumsUrl = "https://plane.example/forums";
  const now = Math.floor(Date.now() / 1000);
  const challenge = await new SignJWT({}).setProtectedHeader({alg:"HS256",typ:"s3rch-identity-challenge-v1"})
    .setIssuer(origin).setAudience(origin).setSubject(pair.pub).setJti("a".repeat(64))
    .setIssuedAt(now).setExpirationTime(now + 60).sign(crypto.getRandomValues(new Uint8Array(32)));
  const session = createBotSession({origin, pair, authUrl, forumsUrl, fetch: async (url, init) => {
    const headers = new Headers(init?.headers);
    assert.equal(headers.get("cookie"), null);
    assert.equal(init?.redirect, "error");
    if (url === forumsUrl + "/authority") {
      assert.equal(headers.get("authorization"), "Bearer bot.token");
      return Response.json({});
    }
    assert.equal(headers.get("authorization"), null);
    if (url === authUrl + "/challenge") return Response.json({challenge});
    assert.equal(url, authUrl + "/exchange");
    const body = JSON.parse(String(init?.body));
    assert.equal(await readForumSignature(body.signature, pair.pub), challenge);
    return Response.json({tokenType:"Bearer", token:"bot.token"});
  }});
  assert.equal(await session.signIn(), true);
  await session.fetch("/forums/authority", {headers:{Cookie:"ignored",Authorization:"ignored"}});
  await assert.rejects(session.fetch("https://foreign.example/authority"));
  await session.close();
  await assert.rejects(session.fetch("/forums/authority"));
});
