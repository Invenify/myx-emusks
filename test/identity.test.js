import test from "node:test";
import assert from "node:assert/strict";

process.env.WORKER_TOKEN = "test-worker-token";
process.env.NODE_ENV = "test";

const { createApp } = await import("../src/server.js");
const pool = await import("../src/sessions.js");
const identityStore = await import("../src/identity.js");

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
    return { status: res.status, json };
  } finally {
    server.close();
  }
}

class FakeEmusks {
  constructor() {
    this.calls = [];
    this.xchat = {
      createIdentity: async ({ pin }) => {
        this.calls.push(["create", pin]);
        return {
          userId: "42",
          version: "100",
          registrationMethod: "CustomPin",
          pinBacked: true,
          publicKeyB64: "public-key",
          signingPublicKeyB64: "signing-public-key",
          identityPrivateJwk: { kty: "EC", d: "SECRET_IDENTITY" },
          signingPrivateJwk: { kty: "EC", d: "SECRET_SIGNING" },
        };
      },
      loadIdentity: async (identity) => {
        this.calls.push(["load", identity.version]);
        return { userId: identity.userId, version: identity.version };
      },
      recover: async (pin) => {
        this.calls.push(["recover", pin]);
        return {
          userId: "42",
          version: "777",
          recovered: true,
          identity: {
            userId: "42",
            version: "777",
            registrationMethod: "CustomPin",
            pinBacked: true,
            publicKeyB64: "public-key",
            signingPublicKeyB64: "signing-public-key",
            identityPrivateJwk: { kty: "EC", d: "RECOVERED_IDENTITY" },
            signingPrivateJwk: { kty: "EC", d: "RECOVERED_SIGNING" },
          },
        };
      },
    };
  }
  async login() {
    return { id: "42" };
  }
}

function reset() {
  pool.setSessionFactory(() => new FakeEmusks());
  pool.dropAll();
  identityStore.dropAll();
}

function create() {
  return createApp({ workerToken: "test-worker-token" });
}

const TOKEN = "a".repeat(40);

test("xchat identity : reponse sans aucune cle privee", async () => {
  reset();
  const app = create();
  const res = await request(app, "/v1/xchat/identity", {
    method: "POST",
    token: "test-worker-token",
    body: { auth_token: TOKEN, mode: "create", pin: "2468" },
  });

  assert.equal(res.status, 200);
  assert.equal(res.json.success, true);
  assert.equal(res.json.data.created, true);
  assert.equal(res.json.data.userId, "42");
  assert.equal(res.json.data.version, "100");
  assert.equal(res.json.data.pinBacked, true);

  // Aucune fuite : ni JWK, ni PIN, ni champ "d".
  const flat = JSON.stringify(res.json);
  assert.ok(!flat.includes("SECRET_IDENTITY"));
  assert.ok(!flat.includes("SECRET_SIGNING"));
  assert.ok(!flat.includes("identityPrivateJwk"));
  assert.ok(!flat.includes("2468"));
});

test("xchat identity : create est idempotent (pas de nouvelle cle)", async () => {
  reset();
  const factory = () => new FakeEmusks();
  pool.setSessionFactory(factory);
  const app = create();

  await request(app, "/v1/xchat/identity", {
    method: "POST",
    token: "test-worker-token",
    body: { auth_token: TOKEN, mode: "create", pin: "2468" },
  });

  const second = await request(app, "/v1/xchat/identity", {
    method: "POST",
    token: "test-worker-token",
    body: { auth_token: TOKEN, mode: "create", pin: "2468" },
  });

  assert.equal(second.json.success, true);
  assert.equal(second.json.data.created, false);
  assert.equal(second.json.data.version, "100");
});

test("xchat identity : recover avec PIN remplace l'identite", async () => {
  reset();
  const app = create();
  const res = await request(app, "/v1/xchat/identity", {
    method: "POST",
    token: "test-worker-token",
    body: { auth_token: TOKEN, mode: "recover", pin: "1357" },
  });

  assert.equal(res.json.success, true);
  assert.equal(res.json.data.recovered, true);
  assert.equal(res.json.data.version, "777");
});

test("xchat identity : PIN absent et identite inconnue -> erreur metier", async () => {
  reset();
  const app = create();
  const res = await request(app, "/v1/xchat/identity", {
    method: "POST",
    token: "test-worker-token",
    body: { auth_token: TOKEN, mode: "ensure" },
  });

  assert.equal(res.status, 200);
  assert.equal(res.json.success, false);
  assert.equal(res.json.error.code, "XCHAT_IDENTITY_MISSING");
});

test("xchat identity : PIN mal forme -> 400", async () => {
  reset();
  const app = create();
  const res = await request(app, "/v1/xchat/identity", {
    method: "POST",
    token: "test-worker-token",
    body: { auth_token: TOKEN, mode: "create", pin: "12" },
  });

  assert.equal(res.status, 400);
});

test("xchat identity : statut et oubli", async () => {
  reset();
  const app = create();

  const before = await request(app, `/v1/xchat/identity?auth_token=${TOKEN}`, {
    token: "test-worker-token",
  });
  assert.equal(before.json.data.present, false);

  await request(app, "/v1/xchat/identity", {
    method: "POST",
    token: "test-worker-token",
    body: { auth_token: TOKEN, mode: "create", pin: "2468" },
  });

  const after = await request(app, `/v1/xchat/identity?auth_token=${TOKEN}`, {
    token: "test-worker-token",
  });
  assert.equal(after.json.data.present, true);
  assert.equal(after.json.data.version, "100");

  const dropped = await request(app, `/v1/xchat/identity?auth_token=${TOKEN}`, {
    method: "DELETE",
    token: "test-worker-token",
  });
  assert.equal(dropped.json.dropped, true);

  const gone = await request(app, `/v1/xchat/identity?auth_token=${TOKEN}`, {
    token: "test-worker-token",
  });
  assert.equal(gone.json.data.present, false);
});

test("xchat identity : endpoint protege par le Bearer", async () => {
  reset();
  const app = create();
  const res = await request(app, "/v1/xchat/identity", {
    method: "POST",
    body: { auth_token: TOKEN, mode: "ensure" },
  });
  assert.equal(res.status, 401);
});
