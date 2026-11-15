// Decouverte anonyme : pool de jetons invites (guest tokens).
//
// Un jeton invite est ce que x.com utilise quand personne n'est
// connecte. Il ne donne acces qu'a la lecture publique (profils,
// tweets, top posts) et il est lie a l'IP qui l'a active : un pool sur
// Tor (un circuit par jeton) repartit la charge et evite d'engager un
// compte du parc pour de la simple recolte.
//
// Regles :
// - un seul client guest, serialise : emusks fait tourner les jetons
//   du pool et retente sur 429 / 401 / code 88 / code 239 ;
// - quand tout le pool est epuise, on reactive un pool neuf une seule
//   fois (pas de boucle) ;
// - les jetons ne sortent JAMAIS du worker (ni statut, ni reponse).

import Emusks, { createGuestTokens } from "emusks";
import config from "./config.js";

let client = null;
let pool = [];
let loadedAt = 0;
let lastError = null;
let chain = Promise.resolve();
let activating = null;

// Injecteur de dependances pour les tests : aucun acces reseau.
export let guestFactory = () => new Emusks();
export function setGuestFactory(fn) {
  guestFactory = fn;
}

function guestError(message, code = "GUEST_ERROR", status = 502) {
  const err = new Error(message);
  err.code = code;
  err.status = status;
  return err;
}

function normalizeTor(value) {
  const raw = String(value || "").trim();
  if (!raw) return null;
  if (raw === "1" || raw.toLowerCase() === "true") return "socks5h://127.0.0.1:9050";
  return raw;
}

/** Transport utilise, sans jamais exposer d'identifiants de proxy. */
export function transport() {
  if (normalizeTor(config.guestTor)) return "tor";
  if (config.guestProxy) return "proxy";
  return "direct";
}

export function status() {
  return {
    enabled: config.guestEnabled,
    ready: client !== null,
    transport: transport(),
    // Nombre de jetons actifs, jamais leur valeur.
    tokens: pool.length || (client ? 1 : 0),
    loadedAt: loadedAt || null,
    lastError,
  };
}

export function dropAll() {
  client = null;
  pool = [];
  loadedAt = 0;
  lastError = null;
}

async function activatePool() {
  const tor = normalizeTor(config.guestTor);
  const proxy = config.guestProxy || null;

  // Jetons sauvegardes (objets createGuestToken ou chaines).
  if (config.guestTokens.length > 0) {
    return { tokens: config.guestTokens, proxy, tor };
  }

  // Sans proxy/Tor, laisser emusks activer un jeton sur l'IP du worker.
  if (!tor && !proxy) {
    return { tokens: [], proxy: null, tor: null };
  }

  const count = Math.max(1, config.guestPoolSize || 1);
  const options = {};
  if (tor) options.tor = tor;
  if (proxy) options.proxy = proxy;

  const created = await createGuestTokens(count, { ...options, concurrency: 4 });

  if (!Array.isArray(created) || created.length === 0) {
    throw guestError("aucun jeton invite n'a pu etre active", "GUEST_ACTIVATION_FAILED", 502);
  }

  return { tokens: created, proxy, tor };
}

export async function ensureClient() {
  if (!config.guestEnabled) {
    throw guestError("decouverte invitee desactivee (WORKER_GUEST_ENABLED=0)", "GUEST_DISABLED", 403);
  }

  if (client) return client;

  if (activating) return activating;

  activating = (async () => {
    try {
      const activated = await activatePool();
      const instance = guestFactory();

      const login = { type: "guest" };

      if (activated.tokens.length > 0) {
        login.tokens = activated.tokens;
      }

      // Avec un seul jeton cree via Tor, le proxy du jeton est retenu
      // par emusks ; `proxy` sert pour les chaines simples.
      if (activated.proxy) login.proxy = activated.proxy;

      await instance.login(login);

      client = instance;
      pool = activated.tokens;
      loadedAt = Date.now();
      lastError = null;

      return client;
    } catch (err) {
      lastError = String(err?.message || err).slice(0, 200);
      throw err;
    } finally {
      activating = null;
    }
  })();

  return activating;
}

function isPoolExhausted(err) {
  const message = String(err?.message || "").toLowerCase();
  const status = Number(err?.status || 0);
  return status === 429 || status === 401 || /rate limit|guest token|unauthorized|quota/.test(message);
}

/**
 * Execute un appel dans le pool invite, en serie.
 * Retente UNE fois apres reactivation si tout le pool est epuise.
 *
 * @returns {Promise<{result: unknown, meta: object|null}>}
 */
export async function run(fn) {
  const task = chain.then(async () => {
    const invoke = async (instance) => {
      let meta = null;
      instance.onResponse = (info) => {
        meta = { status: info?.status, headers: info?.headers ?? {} };
      };
      try {
        const result = await fn(instance);
        return { result, meta };
      } catch (err) {
        if (meta) err.meta = meta;
        throw err;
      } finally {
        instance.onResponse = null;
      }
    };

    const attempt = async () => invoke(await ensureClient());

    try {
      return await attempt();
    } catch (err) {
      if (!isPoolExhausted(err)) throw err;

      // Pool epuise (y compris activation rate-limitee) : reactiver
      // une seule fois, puis reessayer. Jamais de boucle.
      dropAll();
      return attempt();
    }
  });

  chain = task.catch(() => {});
  return task;
}
