// Application Express exportable (tests) - sans effet de bord au chargement.

import express from "express";
import { timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import config from "./config.js";
import * as pool from "./sessions.js";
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

  app.use((_req, res) => {
    res.status(404).json({ error: "route inconnue" });
  });

  return app;
}
