import assert from "node:assert/strict";
import test from "node:test";
import { serviceTarget } from "./spanopticon";

test("service collection paths cannot override the configured gateway", () => {
  const routes = { media: "https://gateway.example/api/v1/storage/events/" };
  assert.equal(serviceTarget("/media/read-wrap?page=1", routes).href, routes.media + "read-wrap?page=1");
  for (const path of ["/unknown", "//foreign", "/media/../vault", "/media/%2e%2e", "/media/x#frag"]) {
    assert.throws(() => serviceTarget(path, routes));
  }
  assert.throws(() => serviceTarget("/media", {media:"http://gateway.example"}));
});
