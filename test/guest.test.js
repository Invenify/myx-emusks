import test from "node:test";
import assert from "node:assert/strict";

process.env.WORKER_TOKEN = "test-worker-token";
process.env.WORKER_GUEST_ENABLED = "1";
process.env.NODE_ENV = "test";

const { createApp } = await import("../src/server.js");
const guest = await import("../src/guest.js");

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

function makeFake({ failCall = false } = {}) {
  const fake = {
    logins: 0,
    calls: [],
    onResponse: null,
    async login(options) {
      fake.logins++;
      fake.loginOptions = options;
      return { id: "guest" };
    },
    users: {
      getByUsername: async (username) => {
        fake.calls.push(["getByUsername", username]);
        if (failCall) {
          const err = new Error("guest token rate limited");
          err.status = 429;
          throw err;
        }
        return { id: "42", username, name: "Organisateur" };
      },
      tweets: async (id, options) => {
        fake.calls.push(["tweets", id]);
        return { tweets: [{ id: "1", text: "Concours RT pour gagner", user: { username: "orga" }, stats: {} }] };
      },
    },
    search: {
      tweets: async () => ({ tweets: [] }),
    },
    syndication: {
      getTweet: async () => ({ __typename: "Tweet" }),
    },
  };
  return fake;
}

const TOKEN = "test-worker-token";

test("guest : Bearer exige", async () => {
  guest.dropAll();
  const app = createApp({ workerToken: TOKEN });
  const res = await request(app, "/v1/guest/call", {
    method: "POST",
    body: { domain: "users", method: "getByUsername", args: ["orga"] },
  });
  assert.equal(res.status, 401);
});

test("guest : la recherche est refusee (compte requis)", async () => {
  guest.dropAll();
  guest.setGuestFactory(() => makeFake());
  const app = createApp({ workerToken: TOKEN });

  const res = await request(app, "/v1/guest/call", {
    method: "POST",
    token: TOKEN,
    body: { domain: "search", method: "tweets", args: ["concours"] },
  });

  assert.equal(res.status, 403);
  assert.equal(res.json.success, false);
});

test("guest : lecture publique autorisee, sans fuite de jeton", async () => {
  guest.dropAll();
  guest.setGuestFactory(() => makeFake());
  const app = createApp({ workerToken: TOKEN });

  const res = await request(app, "/v1/guest/call", {
    method: "POST",
    token: TOKEN,
    body: { domain: "users", method: "getByUsername", args: ["orga"] },
  });

  assert.equal(res.status, 200);
  assert.equal(res.json.success, true);
  assert.equal(res.json.data.username, "orga");
  assert.equal(res.json.endpoint, "guest:users.getByUsername");

  const flat = JSON.stringify(res.json);
  assert.ok(!flat.includes("guest_id"));
  assert.ok(!flat.toLowerCase().includes("token\":"));
});

test("guest : pool epuise -> reactivation unique puis succes", async () => {
  guest.dropAll();

  let created = 0;
  guest.setGuestFactory(() => {
    created++;
    return makeFake({ failCall: created === 1 });
  });

  const app = createApp({ workerToken: TOKEN });

  const res = await request(app, "/v1/guest/call", {
    method: "POST",
    token: TOKEN,
    body: { domain: "users", method: "getByUsername", args: ["orga"] },
  });

  assert.equal(res.status, 200);
  assert.equal(res.json.success, true);
  assert.equal(created, 2, "un seul pool neuf doit etre active");
});

test("guest : statut sans secret", async () => {
  guest.dropAll();
  guest.setGuestFactory(() => makeFake());
  const app = createApp({ workerToken: TOKEN });

  await request(app, "/v1/guest/call", {
    method: "POST",
    token: TOKEN,
    body: { domain: "users", method: "getByUsername", args: ["orga"] },
  });

  const res = await request(app, "/v1/guest/status", { token: TOKEN });

  assert.equal(res.status, 200);
  assert.equal(res.json.data.ready, true);
  assert.equal(res.json.data.enabled, true);
  assert.ok(["direct", "tor", "proxy"].includes(res.json.data.transport));
  assert.equal(typeof res.json.data.tokens, "number");
  assert.ok(!JSON.stringify(res.json).includes("guest_id"));
});
