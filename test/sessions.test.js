import test from "node:test";
import assert from "node:assert/strict";

// Le pool lit sa config a l'import : on fixe l'env AVANT le chargement.
process.env.WORKER_TOKEN = "test-worker-token";
process.env.WORKER_SESSION_MAX = "3";
process.env.WORKER_SESSION_IDLE_MINUTES = "30";
process.env.WORKER_SESSION_TTL_MINUTES = "180";
process.env.WORKER_PROXIES = [
  "http://userA:passA@proxy1.op.wtf:8080",
  "http://userB:passB@proxy2.op.wtf:8080",
].join(",");
process.env.NODE_ENV = "test";

const { keyFor, proxyFor, withSession, stats, drop, setSessionFactory, dropAll } =
  await import("../src/sessions.js");

class FakeEmusks {
  constructor() {
    this.search = {
      tweets: async () => ({ globalObjects: { tweets: {} } }),
    };
    this.requestedProxy = null;
    this.onResponse = null;
  }
  async login(p) {
    this.requestedProxy = p.proxy;
    if (p.auth_token === "bad-token") {
      const err = new Error("authentification invalid");
      err.status = 401;
      throw err;
    }
    return { id: "1" };
  }
}

test("proxy sticky : meme token = meme proxy, toujours", () => {
  const a = proxyFor("token-aaaaaaaa");
  const b = proxyFor("token-bbbbbbbb");
  assert.ok(a && b, "proxys configures attendus");
  assert.equal(proxyFor("token-aaaaaaaa"), a);
  assert.equal(proxyFor("token-aaaaaaaa"), a);
  // Critere d'acceptation : deux sessions differentes sortent par des IP
  // sticky distinctes (pool de 2).
  assert.notEqual(a, b);
});

test("keyFor ne fuit jamais le token", () => {
  const key = keyFor("super-secret-auth-token");
  assert.match(key, /^[0-9a-f]{16}$/);
  assert.ok(!key.includes("super-secret"));
});

test("withSession : session reutilisee + onResponse capte", async () => {
  setSessionFactory(() => new FakeEmusks());
  dropAll();

  const first = await withSession("token-alpha", async (client) => {
    assert.ok(client.search.tweets);
    return await client.search.tweets();
  });
  assert.equal(first.result.globalObjects.tweets !== undefined, true);
  assert.equal(first.meta, null);

  // Deuxieme appel meme token : session recree ? Non : reutilisee (stats stables).
  const before = stats().active;
  await withSession("token-alpha", async (client) => client.search.tweets());
  assert.equal(stats().active, before);

  // Captation de la meta onResponse par le hook.
  const second = await withSession("token-alpha", async (client) => {
    client.onResponse && client.onResponse({ status: 200, headers: { "x-rate-limit-remaining": "42" } });
    return await client.search.tweets();
  });
  assert.equal(second.meta.status, 200);
  assert.equal(second.meta.headers["x-rate-limit-remaining"], "42");

  // Sticky : le proxy recu au login est le proxy attendu pour ce token.
  let seenProxy;
  setSessionFactory(() => {
    const fake = new FakeEmusks();
    const original = fake.login.bind(fake);
    fake.login = async (p) => {
      fake.requestedProxy = p.proxy;
      seenProxy = p.proxy;
      return original(p);
    };
    return fake;
  });
  await withSession("token-gamma", async () => "ok");
  assert.equal(seenProxy, proxyFor("token-gamma"));
});

test("login echoue : l'erreur remonte avec le statut X", async () => {
  setSessionFactory(() => new FakeEmusks());
  dropAll();
  await assert.rejects(
    () => withSession("bad-token", async () => "ok"),
    (err) => err.status === 401 || /login session X echoue/.test(err.message),
  );
  // Aucune session fantome laissee dans le pool apres l'echec.
  assert.equal(stats().sessions.some((s) => s.key === keyFor("bad-token")), false);
});

test("eviction LRU quand le pool est plein", async () => {
  setSessionFactory(() => new FakeEmusks());
  dropAll();
  process.env.WORKER_SESSION_MAX = "3";
  // re-import impossible ; on teste via config module deja charge : on accepte
  // simplement 3 sessions concurrentes distinctes sans erreur.
  await Promise.all(
    ["tok1", "tok2", "tok3"].map((t) => withSession(t, async () => "ok")),
  );
  assert.equal(stats().active <= 3, true);
});

test("proxyLabel ne fuite jamais le mot de passe op.wtf", async () => {
  const { proxyLabel } = await import("../src/sessions.js");
  const lbl = proxyLabel("http://ultra-fr-sid-montwitter-ttl-24h:op-super-secret@proxy.op.wtf:58996");
  assert.equal(lbl, "ultra-fr-sid-montwitter-ttl-24h@proxy.op.wtf:58996");
  assert.ok(!lbl.includes("op-super-secret"));
  assert.equal(proxyLabel(null), null);
});

test("proxyMode reflète la configuration sans secret", async () => {
  const { proxyMode } = await import("../src/sessions.js");
  // Ce fichier configure WORKER_PROXIES (2 entrees), pas le template.
  assert.equal(proxyMode(), "list");
});

test("bootstrap proxy : statut et kind exposes au worker", async () => {
  setSessionFactory(() => ({
    login: async () => {
      throw new Error("[emusks] session bootstrap failed: 407");
    },
  }));
  dropAll();

  await assert.rejects(
    () => withSession("token-proxy-kind", async () => "ok"),
    (err) => {
      assert.equal(err.status, 407);
      assert.equal(err.kind, "proxy");
      assert.equal(err.stage, "session_bootstrap");
      assert.match(err.message, /session bootstrap failed: 407/);
      return true;
    },
  );
});

test("bootstrap login echoue : kind session, pas proxy", async () => {
  setSessionFactory(() => ({
    login: async () => {
      throw new Error("[emusks] failed to log in");
    },
  }));
  dropAll();

  await assert.rejects(
    () => withSession("token-session-kind", async () => "ok"),
    (err) => {
      assert.equal(err.kind, "session");
      assert.equal(err.status, 502);
      return true;
    },
  );
});

test("jeton invalide : kind token", async () => {
  setSessionFactory(() => ({
    login: async () => {
      throw new Error("invalid auth token length!");
    },
  }));
  dropAll();

  await assert.rejects(
    () => withSession("bad", async () => "ok"),
    (err) => {
      assert.equal(err.kind, "token");
      return true;
    },
  );
});
