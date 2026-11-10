import test from "node:test";
import assert from "node:assert/strict";

// Mode WORKER_PROXY_TEMPLATE (format op.wtf) : config lue a l'import.
process.env.WORKER_TOKEN = "test-worker-token";
process.env.WORKER_PROXY_TEMPLATE = "http://res-fr-sid-{account}:op-xxxxxx@proxy.op.wtf:58996";
process.env.WORKER_PROXIES = "http://fallback-liste:1234@p.example:8080";

const { proxyFor, keyFor } = await import("../src/sessions.js");

const TEMPLATE = "http://res-fr-sid-{account}:op-xxxxxx@proxy.op.wtf:58996";

test("le template a priorite sur WORKER_PROXIES", () => {
  const p = proxyFor("token-a", "montwitter");
  assert.equal(p, TEMPLATE.replace("{account}", "montwitter"));
  assert.ok(!p.includes("fallback-liste"));
});

test("sticky session op.wtf par label de compte", () => {
  assert.equal(
    proxyFor("token-a", "montwitter"),
    "http://res-fr-sid-montwitter:op-xxxxxx@proxy.op.wtf:58996",
  );
  assert.equal(
    proxyFor("token-b", "secondcompte"),
    "http://res-fr-sid-secondcompte:op-xxxxxx@proxy.op.wtf:58996",
  );
  assert.notEqual(proxyFor("token-a", "a"), proxyFor("token-a", "b"));
});

test("sans label : cle derivee du token, stable", () => {
  const auto = proxyFor("token-a");
  assert.match(auto, /res-fr-sid-myx-[0-9a-f]{8}:op-xxxxxx@proxy\.op\.wtf:58996/);
  assert.equal(proxyFor("token-a"), auto); // toujours la meme
  assert.notEqual(proxyFor("token-b"), auto); // differente par compte
});

test("deux comptes partant en meme temps : sessions distinctes", () => {
  const a = proxyFor("token-a", "comptealpha");
  const b = proxyFor("token-b", "comptebeta");
  assert.notEqual(a, b);
  assert.ok(a.endsWith(":op-xxxxxx@proxy.op.wtf:58996"));
  assert.ok(b.startsWith("http://res-fr-sid-comptebeta:"));
});
