import test from "node:test";
import assert from "node:assert/strict";
import { lookup, isWrite, ALLOWED } from "../src/whitelist.js";

test("les actions du plan sont whitelistees", () => {
  // Radar
  assert.equal(lookup("search", "tweets"), "read");
  assert.equal(lookup("timelines", "homeLatest"), "read");
  // Upload média base64 depuis l'app X intégrée
  assert.equal(lookup("media", "create"), "write");
  // Liste X des retweeters de concours (radar, module 2)
  assert.equal(lookup("lists", "timeline"), "read");
  assert.equal(isWrite("lists", "timeline"), false);
  // Participation
  assert.equal(lookup("tweets", "create"), "write");
  assert.equal(lookup("tweets", "retweet"), "write");
  assert.equal(lookup("users", "follow"), "write");
  assert.equal(lookup("dms", "send"), "write");
  assert.equal(lookup("xchat", "message"), "write");
  // Profil
  assert.equal(lookup("users", "updateProfile"), "write");
  assert.equal(lookup("users", "updateProfileBanner"), "write");
  // Langue du compte
  assert.equal(lookup("account", "updateSettings"), "write");
  assert.equal(isWrite("account", "updateSettings"), true);
  assert.equal(lookup("account", "settings"), "read");
  // Sante / DMs lecture
  assert.equal(lookup("account", "rateLimitStatus"), "read");
  assert.equal(lookup("dms", "inbox"), "read");
  assert.equal(isWrite("search", "tweets"), false);
});

test("les verbes dangereux ne sont PAS dans la whitelist", () => {
  for (const [domain, method] of [
    ["account", "deactivate"],
    ["account", "logout"],
    ["account", "changePassword"],
    ["account", "disable2FA"],
    ["account", "sessions"],
    ["users", "block"],
    ["emusks", "login"],
  ]) {
    assert.equal(lookup(domain, method), null, `${domain}.${method} ne doit pas etre autorise`);
  }
});

test("n'importe quoi d'autre refuse", () => {
  assert.equal(lookup("tweets", "vote"), "write");
  assert.equal(lookup("xchat", "read"), "read");
  assert.equal(lookup("v1_1", "account/update_profile"), null);
  assert.equal(lookup("constructor", "prototype"), null);
  assert.ok(ALLOWED.size >= 40);
});
