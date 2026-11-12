import test from "node:test";
import assert from "node:assert/strict";

process.env.WORKER_TOKEN = "test-worker-token";
process.env.NODE_ENV = "test";

const { createApp } = await import("../src/server.js");

async function request(app, path, { method = "GET", token, body } = {}) {
  const server = app.listen(0);
  const port = server.address().port;
  try {
    const res = await fetch(`http://127.0.0.1:${port}${path}`, {
      method,
      headers: {
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(body ? { "content-type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const json = await res.json().catch(() => null);
    return { status: res.status, headers: res.headers, json };
  } finally {
    server.close();
  }
}

test("401 sans bearer, /health public", async () => {
  const app = createApp({ workerToken: "test-worker-token" });
  const noAuth = await request(app, "/v1/sessions");
  assert.equal(noAuth.status, 401);
  const badAuth = await request(app, "/v1/sessions", { token: "wrong" });
  assert.equal(badAuth.status, 401);
  const health = await request(app, "/health");
  assert.equal(health.status, 200);
  assert.equal(health.json.status, "ok");
  assert.match(health.json.emusks, /^\d+\.\d+\.\d+/);
  assert.notEqual(health.json.emusks, "unknown");
});

test("action non whitelistee -> 403 (critere d'acceptation)", async () => {
  const app = createApp({ workerToken: "test-worker-token" });
  const res = await request(app, "/v1/call", {
    method: "POST",
    token: "test-worker-token",
    body: { auth_token: "a".repeat(40), domain: "account", method: "deactivate" },
  });
  assert.equal(res.status, 403);
  assert.equal(res.json.success, false);
});

test("champ proxy interdit -> 400, champ account accepte (valide)", async () => {
  const app = createApp({ workerToken: "test-worker-token" });
  const res = await request(app, "/v1/call", {
    method: "POST",
    token: "test-worker-token",
    body: {
      auth_token: "a".repeat(40),
      domain: "account",
      method: "deactivate",
      proxy: "http://x",
    },
  });
  assert.equal(res.status, 400);

  // account est un label non sensible : valide, il n'invalide pas l'appel
  // (la validation 403 whitelist arrive avant le login).
  const withAccount = await request(app, "/v1/call", {
    method: "POST",
    token: "test-worker-token",
    body: {
      auth_token: "a".repeat(40),
      domain: "account",
      method: "deactivate",
      account: "MonTwitter-2",
    },
  });
  assert.equal(withAccount.status, 403);
  assert.equal(withAccount.json.success, false);

  // label mal forme -> 400
  const badAccount = await request(app, "/v1/call", {
    method: "POST",
    token: "test-worker-token",
    body: {
      auth_token: "a".repeat(40),
      domain: "account",
      method: "deactivate",
      account: "mauvais label!",
    },
  });
  assert.equal(badAccount.status, 400);
});

test("parametres manquants -> 400", async () => {
  const app = createApp({ workerToken: "test-worker-token" });
  const noToken = await request(app, "/v1/call", {
    method: "POST",
    token: "test-worker-token",
    body: { domain: "search", method: "tweets" },
  });
  assert.equal(noToken.status, 400);
  const noMethod = await request(app, "/v1/call", {
    method: "POST",
    token: "test-worker-token",
    body: { auth_token: "a".repeat(40), domain: "search" },
  });
  assert.equal(noMethod.status, 400);
  const badArgs = await request(app, "/v1/call", {
    method: "POST",
    token: "test-worker-token",
    body: { auth_token: "a".repeat(40), domain: "search", method: "tweets", args: "nope" },
  });
  assert.equal(badArgs.status, 400);
  // Tentative d'injection de chemin via domain/method -> 400, pas 500.
  const inject = await request(app, "/v1/call", {
    method: "POST",
    token: "test-worker-token",
    body: { auth_token: "a".repeat(40), domain: "../config", method: "foo" },
  });
  assert.equal(inject.status >= 400 && inject.status < 500, true);
});

test("route inconnue -> 404 en JSON", async () => {
  const app = createApp({ workerToken: "test-worker-token" });
  const res = await request(app, "/api/twitter/call", { method: "POST", token: "test-worker-token" });
  assert.equal(res.status, 404);
});

test("/health affiche la version reelle du worker", async () => {
  const { createApp, workerVersion } = await import("../src/server.js");
  const app = createApp({ workerToken: "test-worker-token" });
  const health = await request(app, "/health");
  assert.equal(health.json.version, workerVersion());
  assert.match(health.json.version, /^\d+\.\d+\.\d+$/);
});
