// Application Express exportable (tests) - sans effet de bord au chargement.

import express from "express";
import { timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import config from "./config.js";
import * as pool from "./sessions.js";
import * as identityStore from "./identity.js";
import * as guest from "./guest.js";
import { lookup } from "./whitelist.js";
import { buildSuccess, buildError, rateLimitHttpHeaders } from "./adapter.js";
import { decodeMediaArgs } from "./media-args.js";

const pkg = JSON.parse(readFileSync(fileURLToPath(new URL("../package.json", import.meta.url)), "utf8"));
const require = createRequire(import.meta.url);

export function workerVersion() {
  return pkg.version;
}

/**
 * Version réellement installée d'une dépendance (package.json du
 * paquet). `require("emusks/package.json")` est bloqué par les
 * `exports` du paquet : on part de son point d'entrée résolu.
 */
export function installedVersion(name) {
  try {
    const entry = require.resolve(name);
    const manifest = join(dirname(entry), "..", "package.json");
    const installed = JSON.parse(readFileSync(manifest, "utf8"));
    return installed?.name === name && installed?.version
      ? String(installed.version)
      : "unknown";
  } catch {
    return "unknown";
  }
}

export function createApp({ workerToken = config.workerToken } = {}) {
  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "20mb" }));

  function tokenMatches(provided) {
    if (!workerToken || !provided) return false;
    const a = Buffer.from(String(provided));
    const b = Buffer.from(workerToken);
    return a.length === b.length && timingSafeEqual(a, b);
  }

  function requireBearer(req, res, next) {
    const header = req.headers.authorization || "";
    const [scheme, token] = header.split(" ");
    if (scheme !== "Bearer" || !tokenMatches(token)) {
      return res.status(401).json({ error: "Bearer WORKER_TOKEN requis" });
    }
    next();
  }

  app.get("/health", (_req, res) => {
    res.json({
      status: "ok",
      service: "myx-emusks",
      version: workerVersion(),
      emusks: installedVersion("emusks"),
      uptime_seconds: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
    });
  });

  app.post("/v1/call", requireBearer, async (req, res) => {
    const { auth_token, domain, method, args, account, client } = req.body || {};

    // Contrat : le proxy (URL, identifiants op.wtf) reste decide UNIQUEMENT
    // par le worker (env). Un champ proxy venant de Laravel viole le plan
    // -> 400, sans interpretation. Le champ "account", lui, est un simple
    // label non sensible sert a nommer la sticky session op.wtf.
    if (req.body && req.body.proxy != null) {
      return res.status(400).json({
        error: "parametre 'proxy' interdit : les proxys sont geres cote worker",
      });
    }
    if (!auth_token || typeof auth_token !== "string") {
      return res.status(400).json({ error: "auth_token (string) requis" });
    }
    if (
      account != null &&
      (typeof account !== "string" || !/^[a-zA-Z0-9-]{1,40}$/.test(account))
    ) {
      return res.status(400).json({
        error: "account doit etre un label court [a-zA-Z0-9-] (optionnel)",
      });
    }
    if (client != null && (typeof client !== "string" || !config.allowedClients.includes(client))) {
      return res.status(400).json({
        error: `client invalide (autorisés : ${config.allowedClients.join(", ")})`,
      });
    }
    if (!domain || !method || typeof domain !== "string" || typeof method !== "string") {
      return res.status(400).json({ error: "domain et method (string) requis" });
    }
    if (!/^[a-z][a-zA-Z0-9]*$/.test(domain) || !/^[a-z][a-zA-Z0-9]*$/.test(method)) {
      return res.status(400).json({ error: "domain/method invalide" });
    }
    if (args != null && !Array.isArray(args)) {
      return res.status(400).json({ error: "args doit etre un tableau" });
    }
    if (lookup(domain, method) === null) {
      // Exigence d'acceptation : toute action non whitelistee -> 403.
      return res.status(403).json({
        success: false,
        error: `action ${domain}.${method} non autorisee (whitelist)`,
      });
    }

    try {
      const callArgs = decodeMediaArgs(domain, method, args);

      const { result, meta } = await pool.withSession(
        auth_token,
        (client) => {
          if (!client[domain] || typeof client[domain][method] !== "function") {
            const err = new Error(`methode emusks inexistante : ${domain}.${method}`);
            err.status = 501;
            throw err;
          }
          return client[domain][method](...callArgs);
        },
        typeof account === "string" ? account.toLowerCase() : undefined,
        typeof client === "string" ? client : undefined,
      );
      const payload = await buildSuccess({ endpoint: `${domain}.${method}`, result, meta });
      return res.status(200).set(rateLimitHttpHeaders(payload)).json(payload);
    } catch (err) {
      // Erreur emusks ou login : normalisation complete (succes:false), avec
      // les x-rate-limit-* captes par onResponse, en-tetes et corps.
      const payload = buildError({
        endpoint: `${domain}.${method}`,
        err,
        meta: err?.meta ?? null,
      });
      return res.status(200).set(rateLimitHttpHeaders(payload)).json(payload);
    }
  });

  app.get("/v1/sessions", requireBearer, (_req, res) => {
    res.json({ success: true, ...pool.stats() });
  });

  app.delete("/v1/sessions", requireBearer, (_req, res) => {
    pool.dropAll();
    res.json({ success: true, dropped: true });
  });

  // --- XChat : identite de chiffrement ---------------------------------
  //
  // Endpoint dedie (hors /v1/call) car la creation d'identite manipule
  // des cles privees. Regles :
  // - le PIN ne transite que dans cette requete, n'est jamais journalise
  //   et n'est jamais renvoye ;
  // - aucune cle privee ne sort du worker : la reponse ne contient que
  //   des metadonnees publiques (userId, version, methode, pinBacked) ;
  // - une identite deja en memoire n'est jamais remplacee
  //   implicitement (mode `create` idempotent).

  function validateIdentityRequest(req, res) {
    const { auth_token, account, client } = req.body || {};

    if (!auth_token || typeof auth_token !== "string") {
      res.status(400).json({ error: "auth_token (string) requis" });
      return null;
    }
    if (
      account != null &&
      (typeof account !== "string" || !/^[a-zA-Z0-9-]{1,40}$/.test(account))
    ) {
      res.status(400).json({
        error: "account doit etre un label court [a-zA-Z0-9-] (optionnel)",
      });
      return null;
    }
    if (client != null && (typeof client !== "string" || !config.allowedClients.includes(client))) {
      res.status(400).json({
        error: `client invalide (autorisés : ${config.allowedClients.join(", ")})`,
      });
      return null;
    }

    return {
      authToken: auth_token,
      account: typeof account === "string" ? account.toLowerCase() : undefined,
      client: typeof client === "string" ? client : undefined,
    };
  }

  app.post("/v1/xchat/identity", requireBearer, async (req, res) => {
    if (!config.xchatEnabled) {
      return res.status(403).json({
        success: false,
        error: "XChat desactive sur ce worker (WORKER_XCHAT_ENABLED=0)",
      });
    }

    const input = validateIdentityRequest(req, res);
    if (!input) return undefined;

    const mode = req.body?.mode ?? "ensure";
    const pin = req.body?.pin;

    if (!["ensure", "create", "recover"].includes(String(mode))) {
      return res.status(400).json({
        error: "mode invalide (ensure, create, recover)",
      });
    }
    if (pin != null && (typeof pin !== "string" && typeof pin !== "number")) {
      return res.status(400).json({ error: "pin invalide" });
    }
    if (pin != null && !/^\d{4,12}$/.test(String(pin))) {
      return res.status(400).json({
        error: "pin invalide (4 a 12 chiffres, comme l'app X)",
      });
    }

    try {
      const entry = await pool.acquire(input.authToken, input.account, input.client);
      const { result } = await pool.run(entry, (client) =>
        identityStore.ensure(client, {
          authToken: input.authToken,
          clientName: input.client,
          mode: String(mode),
          pin: pin == null ? undefined : String(pin),
        }),
      );

      return res.status(200).json({
        success: true,
        data: {
          ...identityStore.describe(result.identity),
          created: result.created,
          recovered: result.recovered,
        },
        timestamp: new Date().toISOString(),
      });
    } catch (err) {
      // Erreur metier (identite absente, PIN refuse, session X) :
      // HTTP 200 + success:false, comme /v1/call. Laravel decide.
      const payload = buildError({
        endpoint: "xchat.identity",
        err,
        meta: err?.meta ?? null,
      });
      payload.error.code = err?.code ?? "XCHAT_IDENTITY_ERROR";
      return res.status(200).json(payload);
    }
  });

  app.get("/v1/xchat/identity", requireBearer, (req, res) => {
    const authToken = req.query.auth_token;
    const client = typeof req.query.client === "string" ? req.query.client : undefined;

    if (!authToken || typeof authToken !== "string") {
      return res.status(400).json({ error: "auth_token (query) requis" });
    }
    if (client != null && !config.allowedClients.includes(client)) {
      return res.status(400).json({ error: "client invalide" });
    }

    return res.json({
      success: true,
      data: identityStore.describe(identityStore.peek(authToken, client)),
      timestamp: new Date().toISOString(),
    });
  });

  app.delete("/v1/xchat/identity", requireBearer, (req, res) => {
    const authToken = req.query.auth_token;
    const client = typeof req.query.client === "string" ? req.query.client : undefined;

    if (!authToken || typeof authToken !== "string") {
      return res.status(400).json({ error: "auth_token (query) requis" });
    }

    const dropped = identityStore.forget(authToken, client);

    return res.json({ success: true, dropped });
  });

  // --- Decouverte anonyme : pool de jetons invites ---------------------
  //
  // Aucun auth_token : le worker active ses propres jetons (IP du
  // worker, proxy dedie ou un circuit Tor par jeton). Seules les
  // lectures publiques documentees par emusks sont autorisees.

  const GUEST_ALLOWED = new Set([
    "users.get",
    "users.getByUsername",
    "users.tweets",
    "users.highlights",
    "tweets.get",
    "tweets.getMany",
    "tweets.similar",
    "communities.get",
    "communities.about",
    "trends.available",
    "jetfuel.topPosts",
    "syndication.getTweet",
    "syndication.profile",
    "syndication.profileById",
  ]);

  app.post("/v1/guest/call", requireBearer, async (req, res) => {
    if (!config.guestEnabled) {
      return res.status(403).json({
        success: false,
        error: "decouverte invitee desactivee (WORKER_GUEST_ENABLED=0)",
      });
    }

    const { domain, method, args } = req.body || {};

    if (!domain || !method || typeof domain !== "string" || typeof method !== "string") {
      return res.status(400).json({ error: "domain et method (string) requis" });
    }
    if (!/^[a-z][a-zA-Z0-9]*$/.test(domain) || !/^[a-z][a-zA-Z0-9]*$/.test(method)) {
      return res.status(400).json({ error: "domain/method invalide" });
    }
    if (args != null && !Array.isArray(args)) {
      return res.status(400).json({ error: "args doit etre un tableau" });
    }

    const endpoint = `${domain}.${method}`;

    if (!GUEST_ALLOWED.has(endpoint)) {
      return res.status(403).json({
        success: false,
        error: `methode ${endpoint} non autorisee en invite (lecture publique seulement)`,
      });
    }

    try {
      const { result, meta } = await guest.run((client) => {
        if (!client[domain] || typeof client[domain][method] !== "function") {
          const err = new Error(`methode emusks inexistante en invite : ${endpoint}`);
          err.status = 501;
          throw err;
        }
        return client[domain][method](...(args ?? []));
      });

      const payload = await buildSuccess({ endpoint: `guest:${endpoint}`, result, meta });
      return res.status(200).set(rateLimitHttpHeaders(payload)).json(payload);
    } catch (err) {
      const payload = buildError({
        endpoint: `guest:${endpoint}`,
        err,
        meta: err?.meta ?? null,
      });
      payload.error.code = err?.code ?? "GUEST_ERROR";
      return res.status(200).json(payload);
    }
  });

  app.get("/v1/guest/status", requireBearer, (_req, res) => {
    res.json({ success: true, data: guest.status() });
  });

  app.delete("/v1/guest/status", requireBearer, (_req, res) => {
    guest.dropAll();
    res.json({ success: true, dropped: true });
  });

  app.use((_req, res) => {
    res.status(404).json({ error: "route inconnue" });
  });

  return app;
}
