import test from "node:test";
import assert from "node:assert/strict";
import { decodeMediaArgs } from "../src/media-args.js";

test("media.create base64 -> Buffer + options", () => {
  const args = decodeMediaArgs("media", "create", [
    { base64: Buffer.from("hello").toString("base64"), mediaType: "image/png", type: "tweet", alt_text: "alt" },
  ]);

  assert.ok(Buffer.isBuffer(args[0]));
  assert.equal(args[0].toString(), "hello");
  assert.equal(args[1].mediaType, "image/png");
  assert.equal(args[1].type, "tweet");
  assert.equal(args[1].alt_text, "alt");
});

test("les autres appels ne sont pas réécrits", () => {
  const args = [{ base64: "AAAA" }, { count: 20 }];
  const result = decodeMediaArgs("tweets", "create", args);

  assert.deepEqual(result, args);
  assert.equal(result[0].base64, "AAAA");
});

test("args absents -> tableau vide", () => {
  assert.deepEqual(decodeMediaArgs("media", "create", null), []);
  assert.deepEqual(decodeMediaArgs("media", "create", undefined), []);
});
