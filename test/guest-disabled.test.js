import test from "node:test";
import assert from "node:assert/strict";

process.env.WORKER_TOKEN = "test-worker-token";
process.env.WORKER_GUEST_ENABLED = "0";
process.env.NODE_ENV = "test";

// L'env doit etre fixe AVANT l'import (config lue a l'import).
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
    return { status: res.status, json };
  } finally {
    server.close();
  }
}

test("guest desactive -> 403", async () => {
  const app = createApp({ workerToken: "test-worker-token" });
  const res = await request(app, "/v1/guest/call", {
    method: "POST",
    token: "test-worker-token",
    body: { domain: "users", method: "getByUsername", args: ["orga"] },
  });

  assert.equal(res.status, 403);
  assert.equal(res.json.success, false);
  assert.match(res.json.error, /desactivee/);
});
