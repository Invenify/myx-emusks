import test from "node:test";
import assert from "node:assert/strict";
import {
  buildSuccess,
  buildError,
  rateLimitFromHeaders,
  rateLimitHttpHeaders,
} from "../src/adapter.js";

test("rate limits extraits des en-tetes (casse et tableaux toleres)", () => {
  const rl = rateLimitFromHeaders({
    "X-Rate-Limit-Limit": "50",
    "x-rate-limit-remaining": ["49"],
    "x-rate-limit-reset": "1731360000",
  });
  assert.deepEqual(rl, { limit: 50, remaining: 49, reset: 1731360000 });
  assert.equal(rateLimitFromHeaders({}), null);
});

test("succes graphql normalise : data parsee + rate_limit", async () => {
  const payload = await buildSuccess({
    endpoint: "search.tweets",
    result: { globalObjects: { tweets: { "1": { id: "1" } } } },
    meta: {
      status: 200,
      headers: {
        "x-rate-limit-limit": "50",
        "x-rate-limit-remaining": "49",
        "x-rate-limit-reset": "1731360000",
        "set-cookie": "secret",
      },
    },
  });
  assert.equal(payload.success, true);
  assert.equal(payload.endpoint, "search.tweets");
  assert.equal(payload.status, 200);
  assert.deepEqual(payload.rate_limit, { limit: 50, remaining: 49, reset: 1731360000 });
  assert.deepEqual(payload.data.globalObjects.tweets["1"].id, "1");
  assert.equal(payload.flags.challenge, false);
  // Pas de fuite d'en-tetes sensibles (set-cookie) dans headers.
  assert.equal(payload.headers["set-cookie"], undefined);
  assert.equal(payload.headers["x-rate-limit-remaining"], "49");
});

test("succes avec enveloppe v1.1 est depliee", async () => {
  const payload = await buildSuccess({
    endpoint: "account.rateLimitStatus",
    result: {
      status: 200,
      headers: {},
      json: async () => ({ resources: {} }),
      text: async () => "{}",
    },
    meta: { status: 200, headers: {} },
  });
  assert.equal(payload.success, true);
  assert.deepEqual(payload.data, { resources: {} });
  assert.equal(payload.status, 200);
});

test("erreur 429 normalisee avec rate limit preservee", () => {
  const err = new Error("graphql SearchTimeline failed, HTTP 429 (rate limited)");
  err.status = 429;
  const payload = buildError({ endpoint: "search.tweets", err, meta: null });
  assert.equal(payload.success, false);
  assert.equal(payload.status, 429);
  assert.ok(payload.flags.rate_limited);
  assert.ok(payload.error.message.includes("429"));
});

test("erreur dispose aussi des x-rate-limit-* via meta onResponse", () => {
  const err = new Error("errors: Rate limit exceeded");
  err.status = 429;
  const payload = buildError({
    endpoint: "tweets.like",
    err,
    meta: { status: 429, headers: { "x-rate-limit-remaining": "0", "x-rate-limit-reset": "1731360100" } },
  });
  assert.deepEqual(payload.rate_limit, { limit: null, remaining: 0, reset: 1731360100 });
  const headers = rateLimitHttpHeaders(payload);
  assert.equal(headers["x-rate-limit-remaining"], "0");
});

test("challenge captcha 403 ==> flag x_captcha_challenge", () => {
  const err = new Error("Action forbidden: captcha challenge required (Arkose)");
  err.status = 403;
  const payload = buildError({ endpoint: "tweets.create", err, meta: null });
  assert.equal(payload.flags.challenge, true);
  assert.equal(rateLimitHttpHeaders(payload)["x-captcha-challenge"], "1");
});

test("403 sans captcha n'est pas flagge challenge", () => {
  const err = new Error("This account is suspended");
  err.status = 403;
  const payload = buildError({ endpoint: "users.follow", err, meta: null });
  assert.equal(payload.flags.challenge, false);
});

test("err.rateLimit emusks (reponse non JSON) est restituee", () => {
  const err = new Error("graphql UserTweets failed, HTTP 503");
  err.status = 503;
  err.rateLimit = { limit: 500, remaining: 499, reset: 1731360300 };
  const payload = buildError({ endpoint: "tweets.get", err, meta: null });
  assert.deepEqual(payload.rate_limit, { limit: 500, remaining: 499, reset: 1731360300 });
});

test("erreurs twitter enrichies sont conservees", () => {
  const err = new Error("You have already retweeted this Tweet");
  err.status = 403;
  err.errors = [{ code: 327, message: "You have already retweeted this Tweet" }];
  const payload = buildError({ endpoint: "tweets.retweet", err, meta: null });
  assert.deepEqual(payload.error.errors, [{ code: 327, message: "You have already retweeted this Tweet" }]);
});

test("session bootstrap : kind/stage et flag session conserves", () => {
  const err = new Error("[emusks] session bootstrap failed: 407");
  err.status = 407;
  err.kind = "proxy";
  err.stage = "session_bootstrap";
  const payload = buildError({ endpoint: "account.viewer", err, meta: null });
  assert.equal(payload.error.kind, "proxy");
  assert.equal(payload.error.stage, "session_bootstrap");
  assert.equal(payload.flags.session, true);
});
