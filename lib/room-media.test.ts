import { seaToPrincipalKey } from "./identity/forum-check";
import { forumRotationTestPub } from "./identity/forum-rotation-test-helpers";
import test from "node:test";
import assert from "node:assert/strict";
import { composeRoomMedia, parseRoomMedia, roomMediaText } from "./room-media";
const object=`media_${seaToPrincipalKey(forumRotationTestPub(2))}_${"2".repeat(32)}`;
test("room media encodes only one canonical locator",()=>{
  const body=composeRoomMedia(object);assert.ok(body);assert.equal(parseRoomMedia(body),object);
  assert.match(roomMediaText(body),/Private media reference/);assert.equal(roomMediaText("ordinary chat"),"ordinary chat");
});
test("room references reject URLs, keys, extra fields and malformed payloads",()=>{
  for(const value of [null,{},"", "s3rch-media:v2:"+JSON.stringify([object]),"s3rch-media:v1:broken",
    "s3rch-media:v1:"+JSON.stringify([object,"secret"]),"s3rch-media:v1:"+JSON.stringify({object}),
    "s3rch-media:v1:"+JSON.stringify(["https://example.test/file"]),"s3rch-media:v1:"+" ".repeat(513)])assert.equal(parseRoomMedia(value),null);
  for(const value of ["blob:secret","https://storage.test/file",object+"/../x",object.replace("media_","room_"),"media_bad"])assert.equal(composeRoomMedia(value),null);
});
